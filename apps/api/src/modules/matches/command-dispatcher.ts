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
      // SAVE_INVESTIGATION_DRAFT e SUBMIT_DIAGNOSIS pertencem a User Story 2.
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

  constructor(
    private readonly handle: DatabaseHandle,
    private readonly publisher: EventPublisher,
  ) {
    this.repo = new RunRepository(handle);
    this.idempotency = new CommandIdempotency(handle);
    this.clock = new ClockService(handle);
    this.firewall = new FirewallService(handle);
  }

  dispatch(envelope: CommandEnvelope, ctx: DispatchContext): CommandReceipt {
    const payloadHash = hashCommandPayload(envelope);

    // 1. Retry identico devolve o recibo original — inclusive apos o fim da run.
    const existing = this.idempotency.findExisting(ctx.runId, envelope.commandId, payloadHash);
    if (existing) return existing;

    const command = toEngineCommand(envelope);

    // A sessao precisa estar RUNNING para aceitar acoes de jogo.
    const matchStatus = this.clock.status(ctx.matchId);
    if (matchStatus !== 'RUNNING') {
      throw new HttpError(
        409,
        'MATCH_NOT_RUNNING',
        matchStatus === 'PAUSED' ? 'Sessao pausada.' : 'Sessao nao esta em execucao.',
      );
    }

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

  /** Avanca o tempo de uma run sem comando (usado pelo scheduler). */
  advanceRun(runId: string, matchId: string): PersistedEvent[] {
    let committed: PersistedEvent[] = [];
    this.handle.transaction(() => {
      const gameTimeMs = this.clock.gameTimeMs(matchId);
      const state = this.repo.loadState(runId);
      if (state.status !== 'ACTIVE') return;
      // Reusa o motor puro: avanco temporal sem comando de jogador.
      const outcome = advanceTime(state, gameTimeMs);
      if (outcome.events.length === 0 && outcome.newScheduled.length === 0) return;
      committed = this.repo.persistOutcome(outcome, { actorId: null });
      this.clock.checkpoint(matchId);
    });
    this.publisher.publishCommitted(committed);
    return committed;
  }
}
