/**
 * T037 — alerta final do ERP (FR-029, FR-031).
 *
 * Dispara SOMENTE quando os 9 PCs diferentes do paciente zero estao ENCRYPTED.
 * Nao dispara se ao menos um deles foi isolado ou protegido a tempo.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE, type EngineRunState } from '../../../apps/api/src/engine/state.js';
import { allVulnerablePcsEncrypted } from '../../../apps/api/src/engine/terminal-conditions.js';
import { CTX, assetById, buildState } from './fixtures.js';

const { firstAlertMs, alertIntervalMs, containmentWindowMs, erpAlertDelayMs, erpWindowMs } =
  DEFAULT_CADENCE;

/** Instante em que o n-esimo alerta (1-based) expira sem contencao. */
function encryptionTimeOf(index: number): number {
  return firstAlertMs + (index - 1) * alertIntervalMs + containmentWindowMs;
}

/** Deixa todos os 9 PCs vulneraveis serem criptografados por inacao. */
function runUntilAllPcsEncrypted(): EngineRunState {
  const base = buildState();
  const lastEncryption = encryptionTimeOf(9);
  return advanceTime(base, lastEncryption).state;
}

describe('T037 alerta final do ERP', () => {
  it('nao dispara enquanto restar um PC vulneravel nao criptografado', () => {
    const base = buildState();
    // Avanca so ate a criptografia do 8o PC.
    const out = advanceTime(base, encryptionTimeOf(8));
    expect(allVulnerablePcsEncrypted(out.state)).toBe(false);
    expect(out.state.scheduled.some((e) => e.kind === 'ERP_FINAL_ALERT')).toBe(false);
    expect(assetById(out.state, 'ERP-01').condition).toBe('NORMAL');
  });

  it('dispara quando os 9 PCs nao-paciente-zero estao criptografados', () => {
    const state = runUntilAllPcsEncrypted();
    expect(allVulnerablePcsEncrypted(state)).toBe(true);
    // O paciente zero permanece intacto e nao conta nessa condicao.
    expect(assetById(state, 'FIN-02').condition).not.toBe('ENCRYPTED');
    expect(state.scheduled.some((e) => e.kind === 'ERP_FINAL_ALERT')).toBe(true);
  });

  it('o ERP entra em ALERT com prazo de 10s apos o atraso configurado', () => {
    const state = runUntilAllPcsEncrypted();
    const trigger = encryptionTimeOf(9) + erpAlertDelayMs;
    const out = advanceTime(state, trigger);

    const erp = assetById(out.state, 'ERP-01');
    expect(erp.condition).toBe('ALERT');
    expect(erp.alertDeadlineMs).toBe(trigger + erpWindowMs);
    expect(
      out.events.some((e) => e.type === 'ASSET_ALERT_STARTED' && e.payload.assetId === erp.assetId),
    ).toBe(true);
  });

  it('LOST_ERP: o ERP criptografado encerra a rodada em derrota imediata', () => {
    const state = runUntilAllPcsEncrypted();
    const trigger = encryptionTimeOf(9) + erpAlertDelayMs;
    const out = advanceTime(state, trigger + erpWindowMs);

    expect(assetById(out.state, 'ERP-01').condition).toBe('ENCRYPTED');
    expect(out.state.status).toBe('LOST_ERP');
    const ended = out.events.find((e) => e.type === 'RUN_ENDED');
    expect(ended).toBeDefined();
    expect(ended?.payload).toMatchObject({ status: 'LOST_ERP' });
  });

  it('a pontuacao acumulada e preservada na derrota e nada mais a altera', () => {
    // Contem o primeiro alerta por firewall (+10), perde os 8 PCs restantes.
    // Sem expiracao: o PC contido precisa seguir isolado para este cenario.
    const base = buildState({ cadence: { containmentTtlMaxMs: 0 } });
    const atFirstAlert = advanceTime(base, firstAlertMs);
    const target = atFirstAlert.state.assets.find((a) => a.condition === 'ALERT')!;
    const contained = applyCommand(
      atFirstAlert.state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      firstAlertMs + 1000,
      CTX,
    ).state;
    expect(contained.score).toBe(10);

    // Com um PC salvo por isolamento, a condicao de alerta final NAO dispara.
    const later = advanceTime(contained, encryptionTimeOf(9) + erpAlertDelayMs + erpWindowMs);
    expect(allVulnerablePcsEncrypted(later.state)).toBe(false);
    expect(later.state.status).not.toBe('LOST_ERP');
    expect(later.state.score).toBe(10);
  });

  it('um PC protegido pelo marcador tambem impede a condicao de alerta final', () => {
    const base = buildState();
    const firstTarget = base.scheduled.find((e) => e.kind === 'ALERT_START')!;
    const protectedState = applyCommand(
      base,
      { type: 'CREATE_FILE', assetId: firstTarget.assetId!, name: 'rafua' },
      1000,
      CTX,
    ).state;

    const out = advanceTime(protectedState, encryptionTimeOf(9) + erpAlertDelayMs);
    expect(allVulnerablePcsEncrypted(out.state)).toBe(false);
    expect(assetById(out.state, 'ERP-01').condition).toBe('NORMAL');
  });

  it('o ERP pode ser salvo por contencao durante seu alerta final (+10)', () => {
    const state = runUntilAllPcsEncrypted();
    const trigger = encryptionTimeOf(9) + erpAlertDelayMs;
    const alerted = advanceTime(state, trigger).state;
    const erp = assetById(alerted, 'ERP-01');

    const out = applyCommand(
      alerted,
      { type: 'FIREWALL_BLOCK', assetId: erp.assetId, targetIp: erp.ip },
      trigger + 1000,
      CTX,
    );
    expect(out.result).toBe('CONTAINED');
    expect(out.pointsAwarded).toBe(10);
    expect(out.state.status).toBe('ACTIVE');
    // Salvo apenas por isolamento: a rodada continua ate o limite de tempo.
    expect(out.state.assets.find((a) => a.assetId === erp.assetId)?.connectivity).toBe(
      'ISOLATED_FW',
    );
  });
});
