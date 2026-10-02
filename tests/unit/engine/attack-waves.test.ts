/**
 * Ondas de ataque: ate N ativos comecam a ser criptografados quase juntos
 * (milissegundos de diferenca), com o tamanho de cada onda sorteado pela seed.
 * E a janela de resposta de cada alerta: 10 s.
 */
import { describe, expect, it } from 'vitest';
import {
  planInitialSchedule,
  planWaveSizes,
  WAVE_GAP_MAX_MS,
  WAVE_GAP_MIN_MS,
} from '../../../apps/api/src/engine/attack-schedule.js';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE, type EngineScheduledEvent } from '../../../apps/api/src/engine/state.js';
import { CTX, assetIdFor, buildState } from './fixtures.js';

const { firstAlertMs, alertIntervalMs, containmentWindowMs } = DEFAULT_CADENCE;
const ORDER = Array.from({ length: 9 }, (_, i) => `alvo-${i}`);
const alerts = (seed?: string, cadence = DEFAULT_CADENCE) =>
  planInitialSchedule(ORDER, cadence, seed).filter((p) => p.kind === 'ALERT_START');

describe('janela de resposta', () => {
  it('o padrao e de 10 s para os hosts e para o ERP', () => {
    expect(containmentWindowMs).toBe(10_000);
    expect(DEFAULT_CADENCE.erpWindowMs).toBe(10_000);
  });
});

describe('tamanho das ondas', () => {
  const seeds = Array.from({ length: 200 }, (_, i) => `seed-${i}`);

  it('cada onda tem de 1 ao maximo e juntas cobrem exatamente os 9 PCs', () => {
    for (const seed of seeds) {
      const sizes = planWaveSizes(9, 3, seed);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(9);
      for (const size of sizes) {
        expect(size).toBeGreaterThanOrEqual(1);
        expect(size).toBeLessThanOrEqual(3);
      }
    }
  });

  it('e aleatorio de verdade: aparecem ondas de 1, 2 e 3 ativos', () => {
    const seen = new Set(seeds.flatMap((s) => planWaveSizes(9, 3, s)));
    expect([...seen].sort()).toEqual([1, 2, 3]);
    // E nem toda equipe recebe o mesmo desenho.
    expect(new Set(seeds.map((s) => planWaveSizes(9, 3, s).join(','))).size).toBeGreaterThan(10);
  });

  it('e deterministico para a mesma seed', () => {
    expect(planWaveSizes(9, 3, 'a')).toEqual(planWaveSizes(9, 3, 'a'));
    expect(alerts('a')).toEqual(alerts('a'));
  });

  it('o maximo e configuravel: 1 = um por vez; 2 nunca passa de 2', () => {
    expect(planWaveSizes(9, 1, 'x')).toEqual(Array(9).fill(1));
    for (const seed of seeds) {
      expect(Math.max(...planWaveSizes(9, 2, seed))).toBeLessThanOrEqual(2);
    }
  });
});

describe('horarios do plano', () => {
  const seeds = Array.from({ length: 100 }, (_, i) => `horario-${i}`);

  it('sem seed (ou com maximo 1) o plano e o sequencial de sempre', () => {
    const sequential = ORDER.map((assetId, i) => ({
      kind: 'ALERT_START',
      dueGameMs: firstAlertMs + i * alertIntervalMs,
      assetId,
    }));
    expect(alerts(undefined)).toEqual(sequential);
    expect(alerts('qualquer', { ...DEFAULT_CADENCE, maxAttackWaveSize: 1 })).toEqual(sequential);
  });

  it('todo PC e atacado exatamente uma vez e o timeout continua no plano', () => {
    for (const seed of seeds) {
      const plan = planInitialSchedule(ORDER, DEFAULT_CADENCE, seed);
      expect(plan.filter((p) => p.kind === 'ALERT_START').map((p) => p.assetId).sort()).toEqual([...ORDER].sort());
      expect(plan.filter((p) => p.kind === 'ROUND_TIMEOUT')).toHaveLength(1);
    }
  });

  it('uma onda de N ativos ocupa N casas: o ritmo medio e a duracao do plano nao mudam', () => {
    for (const seed of seeds) {
      const sizes = planWaveSizes(9, 3, seed);
      const dues = alerts(seed).map((p) => p.dueGameMs);
      let slot = 0;
      let index = 0;
      for (const size of sizes) {
        const base = firstAlertMs + slot * alertIntervalMs;
        for (let i = 0; i < size; i += 1) {
          const due = dues[index + i]!;
          expect(due).toBeGreaterThanOrEqual(base);
          // Dentro da onda: poucos milissegundos, nunca perto de mudar de casa.
          expect(due - base).toBeLessThanOrEqual(2 * WAVE_GAP_MAX_MS);
        }
        index += size;
        slot += size;
      }
      // O ultimo ataque nunca passa da casa 9 (a duracao total do plano sequencial).
      expect(Math.max(...dues)).toBeLessThan(firstAlertMs + 8 * alertIntervalMs + 1_000);
    }
  });

  it('dentro de uma onda a diferenca entre ativos e de milissegundos (10 a 250 ms), sempre crescente', () => {
    let waves = 0;
    for (const seed of seeds) {
      const dues = alerts(seed).map((p) => p.dueGameMs);
      for (let i = 1; i < dues.length; i += 1) {
        const delta = dues[i]! - dues[i - 1]!;
        if (delta < alertIntervalMs / 2) {
          waves += 1;
          expect(delta).toBeGreaterThanOrEqual(WAVE_GAP_MIN_MS);
          expect(delta).toBeLessThanOrEqual(WAVE_GAP_MAX_MS);
        }
      }
    }
    expect(waves).toBeGreaterThan(50); // ha muitas rajadas de fato
  });
});

describe('o motor trata uma rajada ativo a ativo', () => {
  /** Estado cujo plano comeca por uma onda de 3 ativos. */
  function stateWithTripleWave() {
    const base = buildState({ withSchedule: false });
    const order = base.assets
      .filter((a) => a.role === 'BUSINESS_PC' && a.assetId !== base.patientZeroAssetId)
      .map((a) => a.assetId);
    let seed = 0;
    while (planWaveSizes(9, 3, `rajada-${seed}`)[0] !== 3) seed += 1;
    const plan = planInitialSchedule(order, DEFAULT_CADENCE, `rajada-${seed}`);
    const scheduled: EngineScheduledEvent[] = plan.map((p, i) => ({
      id: `sched-${i}`,
      kind: p.kind,
      dueGameMs: p.dueGameMs,
      assetId: p.assetId,
      status: 'PENDING',
    }));
    return { state: { ...base, scheduled }, plan };
  }

  it('tres ativos entram em ALERT quase juntos, cada um com o proprio prazo de 10 s', () => {
    const { state, plan } = stateWithTripleWave();
    const [a, b, c] = plan.filter((p) => p.kind === 'ALERT_START').slice(0, 3);

    const out = advanceTime(state, firstAlertMs + 2 * WAVE_GAP_MAX_MS + 1);
    const started = out.events.filter((e) => e.type === 'ASSET_ALERT_STARTED');
    expect(started).toHaveLength(3);
    expect(started.map((e) => e.gameTimeMs)).toEqual([a!.dueGameMs, b!.dueGameMs, c!.dueGameMs]);
    for (const e of started) {
      if (e.type !== 'ASSET_ALERT_STARTED') continue;
      expect(e.payload.deadlineGameMs).toBe(e.gameTimeMs + containmentWindowMs);
    }
    // Ate tres ao mesmo tempo, e so tres.
    expect(out.state.assets.filter((x) => x.condition === 'ALERT')).toHaveLength(3);
    // Os prazos diferem em milissegundos, nao em segundos.
    const deadlines = started.map((e) => (e.type === 'ASSET_ALERT_STARTED' ? e.payload.deadlineGameMs : 0));
    expect(deadlines[2]! - deadlines[0]!).toBeLessThanOrEqual(2 * WAVE_GAP_MAX_MS);
  });

  it('cada ativo da rajada e contido ou criptografado de forma independente, no proprio prazo', () => {
    const { state, plan } = stateWithTripleWave();
    const [a, b, c] = plan.filter((p) => p.kind === 'ALERT_START').slice(0, 3);
    const alerted = advanceTime(state, firstAlertMs + 2 * WAVE_GAP_MAX_MS + 1).state;

    // Conter o 1o e proteger o 2o; deixar o 3o sem acao.
    const contained = applyCommand(
      alerted,
      { type: 'DISABLE_NIC', assetId: a!.assetId! },
      firstAlertMs + 3_000,
      CTX,
    );
    expect(contained.result).toBe('CONTAINED');
    const protectedB = applyCommand(
      contained.state,
      { type: 'CREATE_FILE', assetId: b!.assetId!, name: 'rafua' },
      firstAlertMs + 4_000,
      CTX,
    );
    expect(protectedB.result).toBe('FILE_CREATED');

    // So o 3o e criptografado, exatamente no seu prazo (e nao no dos outros).
    const later = advanceTime(protectedB.state, c!.dueGameMs + containmentWindowMs);
    const encrypted = later.events.filter((e) => e.type === 'ASSET_ENCRYPTED');
    expect(encrypted).toHaveLength(1);
    expect(encrypted[0]!.gameTimeMs).toBe(c!.dueGameMs + containmentWindowMs);
    expect(later.state.assets.find((x) => x.assetId === c!.assetId)?.condition).toBe('ENCRYPTED');
    expect(later.state.assets.find((x) => x.assetId === a!.assetId)?.condition).toBe('NORMAL');
    expect(later.state.assets.find((x) => x.assetId === b!.assetId)?.condition).toBe('NORMAL');
  });

  it('os ativos da rajada nao incluem o paciente zero nem consoles de TI', () => {
    const { state, plan } = stateWithTripleWave();
    const targeted = new Set(plan.filter((p) => p.kind === 'ALERT_START').map((p) => p.assetId));
    expect(targeted.has(state.patientZeroAssetId)).toBe(false);
    expect(targeted.has(assetIdFor('TI-SEC'))).toBe(false);
    expect(targeted.has(assetIdFor('TI-SIEM'))).toBe(false);
  });
});
