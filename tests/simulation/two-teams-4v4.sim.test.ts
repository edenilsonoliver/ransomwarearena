/**
 * Simulacao de partida: 2 times x 4 jogadores, do lobby ao resultado.
 *
 * Rodar:   npx vitest run --config vitest.sim.config.ts
 * Variaveis:
 *   ACME_SIM_SEEDS=3     quantos pares de seeds por cenario (padrao 3 / 2)
 *   ACME_SIM_STRICT=1    falha o teste se houver qualquer defeito (padrao: so relata)
 *
 * Os achados NAO derrubam o teste: ficam em `docs/operations/simulation-report.md`
 * (e `.json`), com seed e instante de jogo para reproduzir cada um.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { Findings } from './findings.js';
import { probeSuppressedAttackRevision, probeTtlReproducibility, reportProbe } from './probes.js';
import { writeReport } from './report.js';
import { fullGameHooks, runScenario, type ScenarioSummary } from './scenarios.js';
import { runSecurityProbes } from './security.js';
import { World } from './world.js';

const findings = new Findings();
const summaries: ScenarioSummary[] = [];
const startedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const seedCount = Number(process.env.ACME_SIM_SEEDS ?? 0);

const ACCELERATED = {
  roundDurationMs: 300_000,
  firstAlertMs: 5_000,
  alertIntervalMs: 8_000,
  containmentWindowMs: 6_000,
  erpAlertDelayMs: 3_000,
  erpWindowMs: 6_000,
  containmentTtlMinMs: 10_000,
  containmentTtlMaxMs: 20_000,
  reattackDelayMs: 3_000,
};

/** K11: o documento diz "1 alerta simultaneo por equipe"; com reataques pode haver mais. */
function noteConcurrency(world: World, scenario: string, max: { A: number; B: number }): void {
  const peak = Math.max(max.A, max.B);
  reportProbe(findings, world, scenario, {
    id: 'K11',
    title:
      'Mais de 3 alertas abertos ao mesmo tempo (ondas de ate 3 somadas aos reataques de hosts cujo isolamento expirou)',
    confirmed: peak > 3,
    accepted: true, // decisao do produto: sem limite de alertas simultaneos
    kind: 'design',
    severity: 'media',
    detail: `Pico de alertas simultaneos: equipe A=${max.A}, equipe B=${max.B} (cadencia ${scenario.startsWith('S2') ? 'acelerada' : 'padrao'}); uma onda inicial tem no maximo 3.`,
  });
}

afterAll(() => {
  const paths = writeReport(findings, summaries, {
    startedAt,
    command: 'npx vitest run --config vitest.sim.config.ts',
  });
  console.log(`\nRelatorio: ${paths.md}\nDados:     ${paths.json}\n`);
  if (process.env.ACME_SIM_STRICT === '1') {
    expect(findings.byKind('defect').map((f) => f.title)).toEqual([]);
  }
});

describe('S1 — jogo completo, cadencia padrao (20 min), 3 seeds', () => {
  const pairs = Array.from({ length: seedCount || 3 }, (_, i) => ({
    A: `alfa-${i + 1}`,
    B: `beta-${i + 1}`,
  }));
  for (const [i, seeds] of pairs.entries()) {
    it(`seeds ${seeds.A} / ${seeds.B}`, async () => {
      const name = `S1#${i + 1}`;
      const { summary, world } = await runScenario(findings, {
        name,
        world: { seedA: seeds.A, seedB: seeds.B },
        // O time B deixa 1 tentativa livre: permite sondar o envio depois do fim (K2).
        bWrongAnswers: 2,
        hooks: (w) => fullGameHooks(w),
      });
      try {
        summaries.push(summary);
        noteConcurrency(world, name, summary.maxConcurrentAlerts);
        // Sanidade do harness: a partida precisa ter terminado de fato.
        expect(['WON_PROTECTION', 'LOST_ERP', 'TIMEOUT']).toContain(summary.teams.A.status);
        expect(['WON_PROTECTION', 'LOST_ERP', 'TIMEOUT']).toContain(summary.teams.B.status);
      } finally {
        await world.close();
      }
    });
  }
});

describe('S2 — estresse: alertas sobrepostos e ciclos de reataque (5 min acelerados)', () => {
  const pairs = Array.from({ length: seedCount || 2 }, (_, i) => ({
    A: `rapido-a${i + 1}`,
    B: `rapido-b${i + 1}`,
  }));
  for (const [i, seeds] of pairs.entries()) {
    it(`seeds ${seeds.A} / ${seeds.B}`, async () => {
      const name = `S2#${i + 1}`;
      const { summary, world } = await runScenario(findings, {
        name,
        world: { seedA: seeds.A, seedB: seeds.B, config: ACCELERATED },
        bWrongAnswers: 3,
        maxGameMs: 330_000,
        hooks: (w) => fullGameHooks(w, { restartAtGameMs: 100_000, churnAtGameMs: 60_000 }),
      });
      try {
        summaries.push(summary);
        noteConcurrency(world, name, summary.maxConcurrentAlerts);
        expect(summary.teams.A.status).toBeDefined();
      } finally {
        await world.close();
      }
    });
  }
});

describe('S3 — seguranca, sessao e autorizacao', () => {
  it('sondas de sessao, bloqueio de login, facilitador externo e outra partida', async () => {
    await runSecurityProbes(findings);
  });
});

describe('S4 — persistencia: revisao apos ataque suprimido e reprodutibilidade da seed', () => {
  it('sondas dirigidas', async () => {
    const world = await World.create({ seedA: 'persist-a', seedB: 'persist-b' });
    try {
      await world.enterLobby();
      await world.start();
      await probeSuppressedAttackRevision(world, findings, 'S4-persistencia');
      await probeTtlReproducibility(world, findings, 'S4-persistencia');
    } finally {
      await world.close();
    }
  });
});
