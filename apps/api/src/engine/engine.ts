/**
 * Nucleo do motor determinístico (T024).
 *
 * Contrato: funcao PURA
 *   (state, command, gameTimeMs, authorizedContext) -> (newState, domainEvents[])
 *
 * GUARDRAILS (plan.md, regras nao-negociaveis 1 e 2):
 * - nao importa Fastify, socket nem driver de banco;
 * - nao chama `Date.now()` nem `setTimeout` — o tempo entra por parametro;
 * - nenhum evento de dominio produzido aqui contem segredo de cenario
 *   (paciente zero, vetor, fila futura, nome do marcador).
 */
import {
  SCORE_POINTS,
  type AnyPendingDomainEvent,
  type CommandResult,
  type ContainmentMethod,
} from '@acme/contracts';
import { randomUUID } from 'node:crypto';
import {
  applyProtectionMarker,
  containAsset,
  encryptAsset,
  hasProtectionMarker,
  startAlert,
} from './asset-transitions.js';
import { isProtectionMarker, validateFileName, MAX_FILES_PER_ASSET } from './file-name.js';
import {
  cloneState,
  findAsset,
  isItConsole,
  protectionWinDedupKey,
  type AuthorizedContext,
  type EngineCommand,
  type EngineRunState,
  type EngineScheduledEvent,
  type ScoreEffect,
} from './state.js';
import {
  allVulnerablePcsEncrypted,
  evaluateTerminal,
  lostAssetsCount,
  type TerminalStatus,
} from './terminal-conditions.js';
import { dueEvents } from './time-authority.js';

/** Resultado de uma passagem pelo motor. */
export interface EngineOutcome {
  state: EngineRunState;
  events: AnyPendingDomainEvent[];
  scores: ScoreEffect[];
  /** Codigo de resultado do comando; ausente quando so houve avanco de tempo. */
  result?: CommandResult;
  pointsAwarded: number;
  /** Revisao final do ativo afetado, para o recibo do comando. */
  assetRevision?: number;
  /** Eventos agendados criados durante esta passagem (a persistir). */
  newScheduled: EngineScheduledEvent[];
}

interface Accumulator {
  state: EngineRunState;
  events: AnyPendingDomainEvent[];
  scores: ScoreEffect[];
  newScheduled: EngineScheduledEvent[];
}

function emit(acc: Accumulator, event: AnyPendingDomainEvent): void {
  acc.events.push(event);
}

/** Aplica um efeito de pontuacao respeitando a chave de deduplicacao. */
function applyScore(acc: Accumulator, effect: ScoreEffect | null, gameTimeMs: number): number {
  if (!effect) return 0;
  if (acc.state.appliedScoreKeys.includes(effect.dedupKey)) return 0;
  acc.state.appliedScoreKeys.push(effect.dedupKey);
  acc.state.score += effect.points;
  acc.scores.push(effect);
  emit(acc, {
    type: 'SCORE_CHANGED',
    gameTimeMs,
    payload: {
      newScore: acc.state.score,
      delta: effect.points,
      reason: effect.kind,
    },
  });
  return effect.points;
}

function replaceAsset(acc: Accumulator, assetId: string, next: EngineRunState['assets'][number]): void {
  acc.state.assets = acc.state.assets.map((a) => (a.assetId === assetId ? next : a));
}

function markProcessed(acc: Accumulator, eventId: string, status: 'PROCESSED' | 'SUPPRESSED'): void {
  acc.state.scheduled = acc.state.scheduled.map((e) => (e.id === eventId ? { ...e, status } : e));
}

function schedule(
  acc: Accumulator,
  kind: EngineScheduledEvent['kind'],
  dueGameMs: number,
  assetId: string | null,
): void {
  const created: EngineScheduledEvent = {
    id: randomUUID(),
    kind,
    dueGameMs,
    assetId,
    status: 'PENDING',
  };
  acc.state.scheduled.push(created);
  acc.newScheduled.push(created);
}

/**
 * Encerra a rodada, congelando pontuacao e suprimindo eventos futuros (FR-033).
 */
function endRun(acc: Accumulator, status: TerminalStatus, gameTimeMs: number): void {
  if (acc.state.status !== 'ACTIVE') return;

  // A vitoria por protecao concede 500 pontos uma unica vez (FR-030).
  if (status === 'WON_PROTECTION') {
    applyScore(
      acc,
      {
        kind: 'PROTECTION_WIN',
        points: SCORE_POINTS.PROTECTION_WIN,
        assetId: null,
        dedupKey: protectionWinDedupKey(acc.state.runId),
      },
      gameTimeMs,
    );
  }

  acc.state.status = status;
  acc.state.endedAtGameMs = gameTimeMs;
  acc.state.endReason = status;
  // Cancela eventos futuros pendentes daquela rodada.
  acc.state.scheduled = acc.state.scheduled.map((e) =>
    e.status === 'PENDING' ? { ...e, status: 'SUPPRESSED' } : e,
  );

  emit(acc, {
    type: 'RUN_ENDED',
    gameTimeMs,
    payload: {
      status,
      lostAssetsCount: lostAssetsCount(acc.state),
      finalScore: acc.state.score,
    },
  });
}

/** Reavalia as condicoes terminais e encerra a rodada se alguma foi atingida. */
function reevaluateTerminal(acc: Accumulator, gameTimeMs: number): void {
  const terminal = evaluateTerminal(acc.state, gameTimeMs);
  if (terminal) endRun(acc, terminal, gameTimeMs);
}

/**
 * Dispara a janela final do ERP quando os 9 PCs vulneraveis estao todos
 * criptografados (FR-029). Se o ERP ja tiver o marcador, a tentativa e suprimida.
 */
function maybeScheduleErpFinalAlert(acc: Accumulator, gameTimeMs: number): void {
  if (acc.state.status !== 'ACTIVE') return;
  if (!allVulnerablePcsEncrypted(acc.state)) return;

  const erp = acc.state.assets.find((a) => a.role === 'ERP');
  if (!erp || erp.condition !== 'NORMAL' || erp.attackConsumed) return;
  if (hasProtectionMarker(erp, acc.state.protectionMarker)) return;

  const alreadyPlanned = acc.state.scheduled.some(
    (e) => e.kind === 'ERP_FINAL_ALERT' && e.status === 'PENDING',
  );
  if (alreadyPlanned) return;

  schedule(acc, 'ERP_FINAL_ALERT', gameTimeMs + acc.state.cadence.erpAlertDelayMs, erp.assetId);
}

/**
 * Processa um evento agendado vencido.
 *
 * Usa `event.dueGameMs` (o instante do prazo), nunca o tempo de processamento:
 * um evento tratado com atraso de polling ainda e datado no seu deadline real,
 * para que a expiracao nao "ganhe" nem "perca" tempo (research.md secao 9).
 */
function processScheduledEvent(acc: Accumulator, event: EngineScheduledEvent): void {
  const windowMs = acc.state.cadence.containmentWindowMs;

  switch (event.kind) {
    case 'ROUND_TIMEOUT': {
      markProcessed(acc, event.id, 'PROCESSED');
      // Timeout preserva a pontuacao sem converte-la em vitoria/derrota (FR-032).
      if (acc.state.status === 'ACTIVE') endRun(acc, 'TIMEOUT', event.dueGameMs);
      return;
    }

    case 'ALERT_START':
    case 'ERP_FINAL_ALERT': {
      const assetId = event.assetId;
      if (!assetId) {
        markProcessed(acc, event.id, 'SUPPRESSED');
        return;
      }
      const asset = findAsset(acc.state, assetId);
      if (!asset) {
        markProcessed(acc, event.id, 'SUPPRESSED');
        return;
      }
      const alertWindow = event.kind === 'ERP_FINAL_ALERT' ? acc.state.cadence.erpWindowMs : windowMs;
      const outcome = startAlert(asset, event.dueGameMs, alertWindow, acc.state.protectionMarker);
      replaceAsset(acc, assetId, outcome.asset);

      if (!outcome.started) {
        // Execucao suprimida (ativo ja protegido) ou alvo inelegivel: sem evento
        // publico de alerta, para nao revelar nada sobre o marcador.
        markProcessed(acc, event.id, 'SUPPRESSED');
        return;
      }
      markProcessed(acc, event.id, 'PROCESSED');
      emit(acc, {
        type: 'ASSET_ALERT_STARTED',
        gameTimeMs: event.dueGameMs,
        payload: { assetId, deadlineGameMs: outcome.deadlineGameMs },
      });
      schedule(acc, 'ENCRYPT_DEADLINE', outcome.deadlineGameMs, assetId);
      return;
    }

    case 'ENCRYPT_DEADLINE': {
      const assetId = event.assetId;
      if (!assetId) {
        markProcessed(acc, event.id, 'SUPPRESSED');
        return;
      }
      const asset = findAsset(acc.state, assetId);
      // Se o ativo saiu de ALERT (contido ou protegido a tempo), o deadline e
      // suprimido sem efeito.
      if (!asset || asset.condition !== 'ALERT') {
        markProcessed(acc, event.id, 'SUPPRESSED');
        return;
      }
      markProcessed(acc, event.id, 'PROCESSED');
      replaceAsset(acc, assetId, encryptAsset(asset));
      emit(acc, {
        type: 'ASSET_ENCRYPTED',
        gameTimeMs: event.dueGameMs,
        payload: { assetId },
      });
      maybeScheduleErpFinalAlert(acc, event.dueGameMs);
      return;
    }
  }
}

/**
 * Avanca o tempo autoritativo da rodada, processando todos os eventos vencidos
 * em ordem de precedencia. Usado tanto pelo scheduler (polling) quanto antes de
 * avaliar qualquer comando — para que uma acao nao "ganhe" tempo por chegar
 * entre dois ciclos de polling (research.md secao 9).
 */
export function advanceTime(state: EngineRunState, gameTimeMs: number): EngineOutcome {
  const acc: Accumulator = {
    state: cloneState(state),
    events: [],
    scores: [],
    newScheduled: [],
  };

  // Laco com limite defensivo: cada iteracao consome ao menos um evento pendente.
  let guard = 0;
  for (;;) {
    guard += 1;
    if (guard > 1000) break;
    if (acc.state.status !== 'ACTIVE') break;
    const due = dueEvents(acc.state.scheduled, gameTimeMs);
    if (due.length === 0) break;
    const next = due[0] as EngineScheduledEvent;
    processScheduledEvent(acc, next);
    reevaluateTerminal(acc, Math.min(next.dueGameMs, gameTimeMs));
  }

  reevaluateTerminal(acc, gameTimeMs);

  return {
    state: acc.state,
    events: acc.events,
    scores: acc.scores,
    pointsAwarded: 0,
    newScheduled: acc.newScheduled,
  };
}

function rejection(
  acc: Accumulator,
  result: CommandResult,
  assetRevision?: number,
): EngineOutcome {
  return {
    state: acc.state,
    events: acc.events,
    scores: acc.scores,
    result,
    pointsAwarded: 0,
    ...(assetRevision === undefined ? {} : { assetRevision }),
    newScheduled: acc.newScheduled,
  };
}

/**
 * Aplica um comando de jogador.
 *
 * Sempre avanca o tempo primeiro: se o deadline do ativo venceu no mesmo
 * instante, a criptografia acontece ANTES e o comando e rejeitado como tardio
 * (FR-066).
 */
export function applyCommand(
  state: EngineRunState,
  command: EngineCommand,
  gameTimeMs: number,
  ctx: AuthorizedContext,
): EngineOutcome {
  // 1. Avanco temporal autoritativo antes de qualquer avaliacao.
  const advanced = advanceTime(state, gameTimeMs);
  const acc: Accumulator = {
    state: advanced.state,
    events: [...advanced.events],
    scores: [...advanced.scores],
    newScheduled: [...advanced.newScheduled],
  };

  // 2. Rodada encerrada congela tudo (FR-033).
  if (acc.state.status !== 'ACTIVE') return rejection(acc, 'REJECTED_RUN_ENDED');

  const asset = findAsset(acc.state, command.assetId);
  // Ativo de outra rodada/equipe: 'REJECTED_WRONG_TEAM' (FR-035).
  if (!asset) return rejection(acc, 'REJECTED_WRONG_TEAM');

  // 3. Concorrencia otimista por ativo: bloqueia apenas ESTE ativo desatualizado.
  if (
    command.expectedAssetRevision !== undefined &&
    command.expectedAssetRevision !== asset.revision
  ) {
    return rejection(acc, 'REJECTED_STALE_REVISION', asset.revision);
  }

  switch (command.type) {
    case 'FIREWALL_BLOCK':
    case 'DISABLE_NIC': {
      const method: ContainmentMethod = command.type === 'FIREWALL_BLOCK' ? 'FIREWALL' : 'NIC';

      // O IP alvo do firewall precisa corresponder ao ativo da propria rodada.
      if (command.type === 'FIREWALL_BLOCK' && command.targetIp !== asset.ip) {
        return rejection(acc, 'REJECTED_TARGET_IP_MISMATCH', asset.revision);
      }

      const outcome = containAsset(asset, method, gameTimeMs, acc.state.runId);
      if (!outcome.contained) return rejection(acc, outcome.reason, asset.revision);

      replaceAsset(acc, asset.assetId, outcome.asset);
      const points = applyScore(acc, outcome.score, gameTimeMs);
      emit(acc, {
        type: 'ASSET_ISOLATED',
        gameTimeMs,
        payload: { assetId: asset.assetId, method, pointsAwarded: points },
      });

      reevaluateTerminal(acc, gameTimeMs);
      return {
        state: acc.state,
        events: acc.events,
        scores: acc.scores,
        result: 'CONTAINED',
        pointsAwarded: points,
        assetRevision: outcome.asset.revision,
        newScheduled: acc.newScheduled,
      };
    }

    case 'CREATE_FILE': {
      if (asset.condition === 'ENCRYPTED') {
        return rejection(acc, 'REJECTED_ENCRYPTED', asset.revision);
      }
      // Terminais de TI nunca recebem arquivos de protecao.
      if (isItConsole(asset)) return rejection(acc, 'REJECTED_NOT_TARGETABLE', asset.revision);

      const validation = validateFileName(command.name);
      if (!validation.ok) return rejection(acc, 'REJECTED_INVALID_NAME', asset.revision);

      const already = asset.files.includes(validation.normalized);
      if (!already && asset.files.length >= MAX_FILES_PER_ASSET) {
        return rejection(acc, 'REJECTED_FILE_LIMIT', asset.revision);
      }

      // Idempotente por nome normalizado (FR-040): recriar nao muda nada e nao
      // revela se aquele nome e a solucao.
      const isMarker = isProtectionMarker(validation.normalized, acc.state.protectionMarker);
      const updated = applyProtectionMarker(asset, validation.normalized);
      replaceAsset(acc, asset.assetId, updated);
      if (isMarker) acc.state.teamCreatedMarker = true;

      // `FILE_CREATED` informa apenas a operacao — nunca `isWinningFile`.
      emit(acc, {
        type: 'FILE_CREATED',
        gameTimeMs,
        payload: { assetId: asset.assetId, fileName: validation.displayName },
      });

      reevaluateTerminal(acc, gameTimeMs);
      return {
        state: acc.state,
        events: acc.events,
        scores: acc.scores,
        result: 'FILE_CREATED',
        pointsAwarded: 0,
        assetRevision: updated.revision,
        newScheduled: acc.newScheduled,
      };
    }
  }

  void ctx;
}
