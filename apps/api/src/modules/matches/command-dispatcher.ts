/**
 * Despacho transacional de comandos (T050, T051, T052, T053).
 *
 * Fluxo unico para toda mutacao de jogo:
 *   1. valida idempotencia (recibo existente -> devolve sem reexecutar);
 *   2. abre UMA transacao curta: avanca o tempo, roda o motor puro, persiste
 *      ativos/agenda/pontuacao/eventos e o recibo;
 *   3. APOS o commit, difunde os eventos por WebSocket.
 *
 * Nenhuma I/O de rede acontece dentro da transacao (research.md secao 3).
 */
import type { CommandEnvelope, CommandReceipt } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { advanceTime, applyCommand, type EngineOutcome } from '../../engine/engine.js';
import { validateFileName } from '../../engine/file-name.js';
import type { EngineCommand } from '../../engine/state.js';
import { HttpError } from '../identity/auth-middleware.js';
import type { EventPublisher } from '../realtime/event-publisher.js';
import { ClockService } from './clock-service.js';
import { CommandIdempotency, hashCommandPayload } from './command-idempotency.js';
import { RunRepository, type PersistedEvent } from './run-repository.js';
import { FirewallService } from '../firewall/firewall-block-handler.js';
import { DraftService } from '../investigation/draft-service.js';
import { DiagnosisHandler } from '../investigation/diagnosis-handler.js';

export interface DispatchContext {
  runId: string;
  matchId: string;
  actorId: string;
}

/** Traduz o envelope publico em um comando do motor (US1). */
function toEngineCommand(envelope: CommandEnvelope): EngineCommand {
  if (!envelope.assetId) {
    throw new HttpError(400, 'ASSET_REQUIRED', 'assetId e obrigatorio para este comando.');
  }
  const base = {
    assetId: envelope.assetId,
    ...(envelope.expectedAssetRevision === undefined
      ? {}
      : { expectedAssetRevision: envelope.expectedAssetRevision }),
  };

  switch (envelope.type) {
    case 'FIREWALL_BLOCK':
      return { type: 'FIREWALL_BLOCK', ...base, targetIp: envelope.payload.targetIp };
    case 'DISABLE_NIC':
      return { type: 'DISABLE_NIC', ...base };
    case 'CREATE_FILE':
      return { type: 'CREATE_FILE', ...base, name: envelope.payload.name };
    default:
      // SAVE_INVESTIGATION_DRAFT e SUBMIT_DIAGNOSIS nao passam pelo motor puro:
      // sao tratados em modulos proprios, antes desta traducao.
      throw new HttpError(
        400,
        'COMMAND_NOT_SUPPORTED',
        'Tipo de comando nao disponivel nesta fase.',
      );
  }
}

export class CommandDispatcher {
  private readonly repo: RunRepository;
  private readonly idempotency: CommandIdempotency;
  private readonly clock: ClockService;
  private readonly firewall: FirewallService;
  private readonly drafts: DraftService;
  private readonly diagnosis: DiagnosisHandler;

  constructor(
    private readonly handle: DatabaseHandle,
    private readonly publisher: EventPublisher,
  ) {
    this.repo = new RunRepository(handle);
    this.idempotency = new CommandIdempotency(handle);
    this.clock = new ClockService(handle);
    this.firewall = new FirewallService(handle);
    this.drafts = new DraftService(handle);
    this.diagnosis = new DiagnosisHandler(handle);
  }

  dispatch(envelope: CommandEnvelope, ctx: DispatchContext): CommandReceipt {
    const payloadHash = hashCommandPayload(envelope);

    // 1. Retry identico devolve o recibo original — inclusive apos o fim da run.
    const existing = this.idempotency.findExisting(ctx.runId, envelope.commandId, payloadHash);
    if (existing) return existing;

    // A sessao precisa estar RUNNING para aceitar acoes de jogo.
    const matchStatus = this.clock.status(ctx.matchId);
    if (matchStatus !== 'RUNNING') {
      throw new HttpError(
        409,
        'MATCH_NOT_RUNNING',
        matchStatus === 'PAUSED' ? 'Sessao pausada.' : 'Sessao nao esta em execucao.',
      );
    }

    // Comandos de investigacao (US2) reusam o MESMO envelope idempotente, mas
    // nao alteram o estado deterministico do motor — tem caminho proprio.
    // O fim da rodada congela tudo (FR-033), inclusive rascunho e diagnostico:
    // sem isso, quem ja leu o gabarito no debriefing poderia pontuar depois.
    if (
      (envelope.type === 'SAVE_INVESTIGATION_DRAFT' || envelope.type === 'SUBMIT_DIAGNOSIS') &&
      this.repo.runRow(ctx.runId)?.status !== 'ACTIVE'
    ) {
      return this.rejectRunEnded(envelope, ctx, payloadHash);
    }
    if (envelope.type === 'SAVE_INVESTIGATION_DRAFT') {
      return this.dispatchDraft(envelope, ctx, payloadHash);
    }
    if (envelope.type === 'SUBMIT_DIAGNOSIS') {
      return this.dispatchDiagnosis(envelope, ctx, payloadHash);
    }

    const command = toEngineCommand(envelope);

    let committed: PersistedEvent[] = [];
    let receipt: CommandReceipt;

    // 2. Transacao curta: motor + persistencia + recibo, sem I/O de rede.
    this.handle.transaction(() => {
      const gameTimeMs = this.clock.gameTimeMs(ctx.matchId);
      const state = this.repo.loadState(ctx.runId);
      const outcome: EngineOutcome = applyCommand(state, command, gameTimeMs, {
        actorId: ctx.actorId,
        runId: ctx.runId,
      });

      const createdFile =
        command.type === 'CREATE_FILE' && outcome.result === 'FILE_CREATED'
          ? (() => {
              const v = validateFileName(command.name);
              return v.ok
                ? { assetId: command.assetId, display: v.displayName, normalized: v.normalized }
                : undefined;
            })()
          : undefined;

      committed = this.repo.persistOutcome(outcome, {
        actorId: ctx.actorId,
        ...(createdFile ? { createdFileName: createdFile } : {}),
      });

      // Regra de firewall simulada: uma por host (UNIQUE(asset_id)).
      if (command.type === 'FIREWALL_BLOCK' && outcome.result === 'CONTAINED') {
        this.firewall.recordRule({
          runId: ctx.runId,
          assetId: command.assetId,
          targetIp: command.targetIp,
          actorId: ctx.actorId,
          createdAtGameMs: gameTimeMs,
        });
      }

      receipt = {
        accepted: outcome.result !== undefined && !outcome.result.startsWith('REJECTED'),
        commandId: envelope.commandId,
        result: outcome.result ?? 'REJECTED_RUN_ENDED',
        pointsAwarded: outcome.pointsAwarded,
        ...(outcome.assetRevision === undefined ? {} : { assetRevision: outcome.assetRevision }),
        sequence: this.repo.currentSequence(ctx.runId),
      };

      this.idempotency.store(
        ctx.runId,
        ctx.actorId,
        envelope.commandId,
        payloadHash,
        receipt,
      );

      this.clock.checkpoint(ctx.matchId);
    });

    // 3. Broadcast SOMENTE apos o commit.
    this.publisher.publishCommitted(committed);

    // `receipt` e sempre atribuido dentro da transacao (ou ela lanca).
    return receipt!;
  }

  /** Recusa um comando de investigacao numa rodada encerrada (recibo idempotente). */
  private rejectRunEnded(
    envelope: CommandEnvelope,
    ctx: DispatchContext,
    payloadHash: string,
  ): CommandReceipt {
    let receipt: CommandReceipt;
    this.handle.transaction(() => {
      receipt = {
        accepted: false,
        commandId: envelope.commandId,
        result: 'REJECTED_RUN_ENDED',
        pointsAwarded: 0,
        sequence: this.repo.currentSequence(ctx.runId),
      };
      this.idempotency.store(ctx.runId, ctx.actorId, envelope.commandId, payloadHash, receipt);
    });
    return receipt!;
  }

  /**
   * `SAVE_INVESTIGATION_DRAFT` — rascunho compartilhado da equipe (T073).
   * Mesma transacao curta: grava rascunho, evento e recibo.
   */
  private dispatchDraft(
    envelope: CommandEnvelope & { type: 'SAVE_INVESTIGATION_DRAFT' },
    ctx: DispatchContext,
    payloadHash: string,
  ): CommandReceipt {
    let committed: PersistedEvent[] = [];
    let receipt: CommandReceipt;

    this.handle.transaction(() => {
      const gameTimeMs = this.clock.gameTimeMs(ctx.matchId);
      const revision = this.drafts.save(
        ctx.runId,
        ctx.actorId,
        envelope.payload.draft,
        gameTimeMs,
      );

      // O evento carrega APENAS a revisao (realtime-events.md): o conteudo do
      // rascunho e buscado por HTTP, no canal da propria equipe.
      committed = this.repo.appendDomainEvents(ctx.runId, [
        { type: 'INVESTIGATION_UPDATED', gameTimeMs, payload: { revision } },
      ]);

      receipt = {
        accepted: true,
        commandId: envelope.commandId,
        result: 'DRAFT_SAVED',
        pointsAwarded: 0,
        sequence: this.repo.currentSequence(ctx.runId),
      };

      this.idempotency.store(ctx.runId, ctx.actorId, envelope.commandId, payloadHash, receipt);
      this.clock.checkpoint(ctx.matchId);
    });

    this.publisher.publishCommitted(committed);
    return receipt!;
  }

  /**
   * `SUBMIT_DIAGNOSIS` — tentativa formal (T074).
   *
   * O acerto concede 500 pontos via `score_events` com `dedup_key` fixa, o que
   * garante "uma unica vez por equipe/rodada" pela propria UNIQUE do schema.
   * O envio so encerra a rodada quando o acerto completa a vitoria (ativos
   * sobreviventes ja protegidos).
   */
  private dispatchDiagnosis(
    envelope: CommandEnvelope & { type: 'SUBMIT_DIAGNOSIS' },
    ctx: DispatchContext,
    payloadHash: string,
  ): CommandReceipt {
    let committed: PersistedEvent[] = [];
    let receipt: CommandReceipt;

    this.handle.transaction(() => {
      const gameTimeMs = this.clock.gameTimeMs(ctx.matchId);
      const outcome = this.diagnosis.submit({
        runId: ctx.runId,
        actorId: ctx.actorId,
        payload: envelope.payload,
        gameTimeMs,
      });

      // Pontuacao contabil idempotente (nada a inserir em rejeicao ou repeticao).
      this.repo.appendScoreEvents(ctx.runId, outcome.scores, ctx.actorId);

      const events: PersistedEvent[] = [];
      if (outcome.scores.length > 0) {
        const newScore = this.repo.projectScore(ctx.runId);
        this.handle.db
          .prepare('UPDATE match_teams SET score = ?, revision = revision + 1 WHERE id = ?')
          .run(newScore, ctx.runId);
        events.push(
          ...this.repo.appendDomainEvents(ctx.runId, [
            {
              type: 'SCORE_CHANGED',
              gameTimeMs,
              payload: {
                newScore,
                delta: outcome.pointsAwarded,
                reason: 'DIAGNOSIS_CORRECT',
              },
            },
          ]),
        );
      }

      // `DIAGNOSIS_RESULT` vai somente ao canal da equipe autora.
      events.push(
        ...this.repo.appendDomainEvents(ctx.runId, [
          { type: 'DIAGNOSIS_RESULT', gameTimeMs, payload: outcome.eventPayload },
        ]),
      );

      // A vitoria exige ativos protegidos E diagnostico correto: se a protecao
      // ja estava completa, este acerto encerra a rodada pelo motor.
      if (outcome.result === 'DIAGNOSIS_CORRECT') {
        const state = this.repo.loadState(ctx.runId);
        if (state.status === 'ACTIVE') {
          const advanced = advanceTime(state, gameTimeMs);
          if (advanced.events.length > 0 || advanced.newScheduled.length > 0) {
            events.push(...this.repo.persistOutcome(advanced, { actorId: ctx.actorId }));
          }
        }
      }
      committed = events;

      receipt = {
        accepted: outcome.accepted,
        commandId: envelope.commandId,
        result: outcome.result,
        pointsAwarded: outcome.pointsAwarded,
        sequence: this.repo.currentSequence(ctx.runId),
        message: outcome.message,
      };

      this.idempotency.store(ctx.runId, ctx.actorId, envelope.commandId, payloadHash, receipt);
      this.clock.checkpoint(ctx.matchId);
    });

    this.publisher.publishCommitted(committed);
    return receipt!;
  }

  /** Avanca o tempo de uma run sem comando (usado pelo scheduler). */
  advanceRun(runId: string, matchId: string): PersistedEvent[] {
    let committed: PersistedEvent[] = [];
    this.handle.transaction(() => {
      const gameTimeMs = this.clock.gameTimeMs(matchId);
      const state = this.repo.loadState(runId);
      if (state.status !== 'ACTIVE') return;
      // Reusa o motor puro: avanco temporal sem comando de jogador.
      const outcome = advanceTime(state, gameTimeMs);
      // Persiste tambem as mudancas "silenciosas" (so revisao/status de eventos,
      // sem evento de dominio): o que o motor usa precisa ser o que esta no banco.
      if (!this.repo.hasChanges(state, outcome)) return;
      committed = this.repo.persistOutcome(outcome, { actorId: null });
      this.clock.checkpoint(matchId);
    });
    this.publisher.publishCommitted(committed);
    return committed;
  }
}
