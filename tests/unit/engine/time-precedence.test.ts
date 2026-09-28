/**
 * T040 — precedencia temporal (FR-066, command-envelope.md).
 *
 * - Um comando recebido EXATAMENTE no milissegundo do deadline e tardio: a
 *   criptografia vence.
 * - O timeout global tem precedencia sobre acoes de jogador.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { dueEvents, isLate } from '../../../apps/api/src/engine/time-authority.js';
import { CTX, assetIdFor, buildState } from './fixtures.js';

const { firstAlertMs, containmentWindowMs, roundDurationMs } = DEFAULT_CADENCE;
const DEADLINE = firstAlertMs + containmentWindowMs;

function stateInAlert() {
  return advanceTime(buildState(), firstAlertMs).state;
}

describe('T040 precedencia temporal', () => {
  it('isLate: empate no deadline conta como tardio', () => {
    expect(isLate(1000, 999)).toBe(false);
    expect(isLate(1000, 1000)).toBe(true);
    expect(isLate(1000, 1001)).toBe(true);
  });

  it('contencao 1ms antes do prazo e aceita', () => {
    const state = stateInAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      DEADLINE - 1,
      CTX,
    );
    expect(out.result).toBe('CONTAINED');
    expect(out.pointsAwarded).toBe(10);
  });

  it('contencao EXATAMENTE no prazo perde para a criptografia', () => {
    const state = stateInAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      DEADLINE,
      CTX,
    );

    // A criptografia foi processada no avanco de tempo, antes do comando.
    expect(out.events.some((e) => e.type === 'ASSET_ENCRYPTED')).toBe(true);
    expect(out.result).toBe('REJECTED_ENCRYPTED');
    expect(out.pointsAwarded).toBe(0);
    expect(out.state.assets.find((a) => a.assetId === target.assetId)?.condition).toBe('ENCRYPTED');
  });

  it('criacao do marcador exatamente no prazo tambem e tardia', () => {
    const state = stateInAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'rafua' },
      DEADLINE,
      CTX,
    );
    expect(out.result).toBe('REJECTED_ENCRYPTED');
  });

  it('o timeout global tem precedencia sobre a acao do jogador', () => {
    // Para chegar ao timeout a rodada precisa nao vencer nem perder: o ERP e
    // protegido (nao cai) e o primeiro PC e contido (sobrevive sem marcador).
    const withErpSafe = applyCommand(
      buildState(),
      { type: 'CREATE_FILE', assetId: assetIdFor('ERP-01'), name: 'rafua' },
      500,
      CTX,
    ).state;
    const firstAlerted = advanceTime(withErpSafe, firstAlertMs).state;
    const saved = firstAlerted.assets.find((a) => a.condition === 'ALERT')!;
    const survived = applyCommand(
      firstAlerted,
      { type: 'DISABLE_NIC', assetId: saved.assetId },
      firstAlertMs + 1000,
      CTX,
    ).state;

    const secondAlert = firstAlertMs + DEFAULT_CADENCE.alertIntervalMs;
    const state = advanceTime(survived, secondAlert).state;
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      roundDurationMs,
      CTX,
    );
    expect(out.state.status).toBe('TIMEOUT');
    expect(out.result).toBe('REJECTED_RUN_ENDED');
    expect(out.pointsAwarded).toBe(0);
  });

  it('dueEvents ordena por prazo e, em empate, por prioridade de tipo', () => {
    const sameTime = 5000;
    const events = [
      { id: 'a', kind: 'ALERT_START' as const, dueGameMs: sameTime, assetId: 'x', status: 'PENDING' as const },
      { id: 'b', kind: 'ROUND_TIMEOUT' as const, dueGameMs: sameTime, assetId: null, status: 'PENDING' as const },
      { id: 'c', kind: 'ENCRYPT_DEADLINE' as const, dueGameMs: sameTime, assetId: 'x', status: 'PENDING' as const },
    ];
    const ordered = dueEvents(events, sameTime).map((e) => e.kind);
    expect(ordered).toEqual(['ROUND_TIMEOUT', 'ENCRYPT_DEADLINE', 'ALERT_START']);
  });

  it('dueEvents inclui o evento no instante exato do prazo (<=) e ignora futuros', () => {
    const events = [
      { id: 'a', kind: 'ENCRYPT_DEADLINE' as const, dueGameMs: 1000, assetId: 'x', status: 'PENDING' as const },
      { id: 'b', kind: 'ENCRYPT_DEADLINE' as const, dueGameMs: 1001, assetId: 'y', status: 'PENDING' as const },
    ];
    expect(dueEvents(events, 1000).map((e) => e.id)).toEqual(['a']);
    expect(dueEvents(events, 999)).toHaveLength(0);
  });

  it('ignora eventos ja processados ou suprimidos', () => {
    const events = [
      { id: 'a', kind: 'ALERT_START' as const, dueGameMs: 100, assetId: 'x', status: 'PROCESSED' as const },
      { id: 'b', kind: 'ALERT_START' as const, dueGameMs: 100, assetId: 'y', status: 'SUPPRESSED' as const },
    ];
    expect(dueEvents(events, 10_000)).toHaveLength(0);
  });

  it('um comando nao ganha tempo por chegar entre ciclos de polling', () => {
    // Sem nenhum advanceTime intermediario, o comando em t=DEADLINE+5000 ainda
    // enxerga a criptografia que ocorreu em t=DEADLINE.
    const state = stateInAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      DEADLINE + 5000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_ENCRYPTED');
  });
});
