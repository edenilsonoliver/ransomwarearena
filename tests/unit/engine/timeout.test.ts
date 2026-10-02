/**
 * T039 — timeout aos 1.200.000ms (FR-032).
 * Preserva a pontuacao sem converte-la em vitoria ou derrota.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { CTX, assetIdFor, buildState } from './fixtures.js';

const DURATION = DEFAULT_CADENCE.roundDurationMs; // 1_200_000

/**
 * Estado que sobrevive ate o timeout, sem vencer nem perder.
 *
 * Com inacao TOTAL a rodada nunca chega aos 20 minutos: os 9 PCs vulneraveis
 * sao criptografados, o ERP entra em alerta final e cai em LOST_ERP (~735s).
 * Mas apenas proteger o ERP tambem nao serve: sobrando so o paciente zero (ja
 * marcado) e o ERP marcado, a vitoria por protecao dispara.
 *
 * O caminho real de TIMEOUT exige um ativo de negocio SOBREVIVENTE e SEM
 * marcador. Aqui: o ERP e protegido (nao cai) e o primeiro PC em alerta e
 * contido por firewall (sobrevive isolado, sem marcador) — a rodada entao corre
 * sem resultado terminal ate os 1.200.000ms.
 *
 * A expiracao das contencoes fica desligada aqui: este arquivo testa o timeout,
 * nao a volta do host a condicao de alvo (ver containment-expiry.test.ts).
 */
function stateSurvivingToTimeout() {
  const withErpSafe = applyCommand(
    buildState({ cadence: { containmentTtlMaxMs: 0 } }),
    { type: 'CREATE_FILE', assetId: assetIdFor('ERP-01'), name: 'rafua' },
    1000,
    CTX,
  ).state;
  const alerted = advanceTime(withErpSafe, DEFAULT_CADENCE.firstAlertMs).state;
  const target = alerted.assets.find((a) => a.condition === 'ALERT');
  if (!target) throw new Error('nenhum ativo em alerta na fixture de timeout');
  return applyCommand(
    alerted,
    { type: 'DISABLE_NIC', assetId: target.assetId },
    DEFAULT_CADENCE.firstAlertMs + 1000,
    CTX,
  ).state;
}

describe('T039 timeout da rodada', () => {
  it('a duracao default e de 20 minutos', () => {
    expect(DURATION).toBe(1_200_000);
  });

  it('nao encerra em 1.199.999ms', () => {
    const out = advanceTime(stateSurvivingToTimeout(), DURATION - 1);
    expect(out.state.status).toBe('ACTIVE');
  });

  it('encerra exatamente em 1.200.000ms com status TIMEOUT', () => {
    const out = advanceTime(stateSurvivingToTimeout(), DURATION);
    expect(out.state.status).toBe('TIMEOUT');
    expect(out.state.endedAtGameMs).toBe(DURATION);
    const ended = out.events.find((e) => e.type === 'RUN_ENDED');
    expect(ended?.payload).toMatchObject({ status: 'TIMEOUT' });
  });

  it('preserva a pontuacao acumulada sem bonus de vitoria', () => {
    // A fixture ja contem um alerta por placa de rede (+5). Aqui o segundo
    // alerta e contido por firewall (+10), totalizando 15.
    const base = stateSurvivingToTimeout();
    expect(base.score).toBe(5);

    const secondAlert = DEFAULT_CADENCE.firstAlertMs + DEFAULT_CADENCE.alertIntervalMs;
    const alerted = advanceTime(base, secondAlert);
    const target = alerted.state.assets.find((a) => a.condition === 'ALERT')!;
    const contained = applyCommand(
      alerted.state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      secondAlert + 1000,
      CTX,
    ).state;

    const out = advanceTime(contained, DURATION);
    expect(out.state.status).toBe('TIMEOUT');
    // Nem 500 de vitoria, nem subtracao: exatamente 5 + 10 das contencoes.
    expect(out.state.score).toBe(15);
    expect(out.state.score).toBeGreaterThanOrEqual(0);
  });

  it('nao converte o timeout em vitoria nem em derrota', () => {
    const out = advanceTime(stateSurvivingToTimeout(), DURATION + 60_000);
    expect(out.state.status).toBe('TIMEOUT');
    expect(out.state.status).not.toBe('WON_PROTECTION');
    expect(out.state.status).not.toBe('LOST_ERP');
    expect(out.scores.filter((s) => s.kind === 'PROTECTION_WIN')).toHaveLength(0);
  });

  it('cancela eventos futuros pendentes ao expirar', () => {
    const out = advanceTime(stateSurvivingToTimeout(), DURATION);
    expect(out.state.scheduled.every((e) => e.status !== 'PENDING')).toBe(true);
  });

  it('rejeita comandos apos o timeout', () => {
    const timedOut = advanceTime(stateSurvivingToTimeout(), DURATION).state;
    const target = timedOut.assets.find((a) => a.role === 'BUSINESS_PC')!;
    const out = applyCommand(
      timedOut,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'rafua' },
      DURATION + 5000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_RUN_ENDED');
  });

  it('emite RUN_ENDED uma unica vez mesmo com varios avancos de tempo', () => {
    const first = advanceTime(stateSurvivingToTimeout(), DURATION);
    expect(first.events.filter((e) => e.type === 'RUN_ENDED')).toHaveLength(1);
    const second = advanceTime(first.state, DURATION + 10_000);
    expect(second.events.filter((e) => e.type === 'RUN_ENDED')).toHaveLength(0);
  });
});
