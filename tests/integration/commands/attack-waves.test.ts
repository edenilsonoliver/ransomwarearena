/**
 * Ondas de ataque no inicio real da partida: o plano gravado no banco agrupa os
 * PCs em rajadas de ate 3 ativos (milissegundos de diferenca), sorteadas pela seed
 * de cada equipe.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  WAVE_GAP_MAX_MS,
  WAVE_GAP_MIN_MS,
} from '../../../apps/api/src/engine/attack-schedule.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { createHttpHarness } from '../http-harness.js';
import { createHarness, startTwoTeamMatch, type Harness } from '../harness.js';

const { firstAlertMs, alertIntervalMs } = DEFAULT_CADENCE;

/** O jogo real: ondas de ate 3 ativos (o harness usa plano sequencial por padrao). */
const WAVES = { maxAttackWaveSize: 3 };

/** Horarios planejados dos ALERT_START de uma run, em ordem. */
function plannedAlerts(h: Harness, runId: string): number[] {
  return (
    h.handle.db
      .prepare("SELECT due_game_ms AS due FROM scheduled_events WHERE run_id = ? AND kind = 'ALERT_START' ORDER BY due_game_ms")
      .all(runId) as { due: number }[]
  ).map((r) => r.due);
}

/** Agrupa horarios em ondas: dois ataques a menos de 1 s um do outro sao a mesma onda. */
function waveSizes(dues: number[]): number[] {
  const sizes: number[] = [];
  dues.forEach((due, i) => {
    if (i > 0 && due - dues[i - 1]! < 1_000) sizes[sizes.length - 1]! += 1;
    else sizes.push(1);
  });
  return sizes;
}

describe('plano de ataques de uma partida real', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await createHarness();
  });
  afterEach(() => h.cleanup());

  it('cada equipe recebe 9 ataques em ondas de 1 a 3 ativos, com milissegundos dentro da onda', () => {
    const match = startTwoTeamMatch(h, undefined, WAVES);
    for (const runId of [match.teamA.runId, match.teamB.runId]) {
      const dues = plannedAlerts(h, runId);
      expect(dues).toHaveLength(9);
      const sizes = waveSizes(dues);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(9);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(3);
      expect(dues[0]).toBe(firstAlertMs); // a 1a onda comeca na hora de sempre

      // Diferenca entre vizinhos da mesma onda: 10 a 250 ms.
      for (let i = 1; i < dues.length; i += 1) {
        const delta = dues[i]! - dues[i - 1]!;
        if (delta < 1_000) {
          expect(delta).toBeGreaterThanOrEqual(WAVE_GAP_MIN_MS);
          expect(delta).toBeLessThanOrEqual(WAVE_GAP_MAX_MS);
        }
      }
    }
  });

  it('o desenho e aleatorio: varias partidas produzem rajadas de mais de um ativo e desenhos diferentes', () => {
    const designs = new Set<string>();
    let multi = 0;
    for (let i = 0; i < 6; i += 1) {
      const match = startTwoTeamMatch(h, undefined, WAVES);
      for (const runId of [match.teamA.runId, match.teamB.runId]) {
        const sizes = waveSizes(plannedAlerts(h, runId));
        designs.add(sizes.join('-'));
        multi += sizes.filter((s) => s > 1).length;
      }
    }
    expect(multi).toBeGreaterThan(0);
    expect(designs.size).toBeGreaterThan(1);
  });

  it('maxAttackWaveSize = 1 devolve o plano sequencial (um ataque a cada 75 s, sem milissegundos)', () => {
    const match = startTwoTeamMatch(h, undefined, { maxAttackWaveSize: 1 });
    for (const runId of [match.teamA.runId, match.teamB.runId]) {
      expect(plannedAlerts(h, runId)).toEqual(
        Array.from({ length: 9 }, (_, i) => firstAlertMs + i * alertIntervalMs),
      );
    }
  });

  it('a rajada chega ao jogo: a 1a onda coloca ate 3 ativos em ALERT quase juntos, cada um com 10 s', () => {
    // Procura uma partida cuja 1a onda tenha mais de um ativo.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const match = startTwoTeamMatch(h, undefined, WAVES);
      const dues = plannedAlerts(h, match.teamA.runId);
      const first = waveSizes(dues)[0]!;
      if (first < 2) continue;

      h.setGameTime(match.matchId, dues[first - 1]! + 1);
      h.dispatcher.advanceRun(match.teamA.runId, match.matchId);
      const alerting = h.handle.db
        .prepare("SELECT alert_deadline_ms AS d FROM assets WHERE run_id = ? AND condition = 'ALERT' ORDER BY alert_deadline_ms")
        .all(match.teamA.runId) as { d: number }[];
      expect(alerting).toHaveLength(first);
      expect(alerting.map((a) => a.d)).toEqual(dues.slice(0, first).map((d) => d + 10_000));
      return;
    }
    throw new Error('nenhuma partida sorteou uma 1a onda com mais de um ativo em 12 tentativas');
  });
});

describe('configuracao da sessao', () => {
  it('maxAttackWaveSize aceita 1 a 5 e recusa fora disso', async () => {
    const h = await createHttpHarness();
    try {
      await h.createUser('fac', 'FACILITATOR');
      const fac = await h.login('fac');
      const teamIds = [] as string[];
      await h.createUser('admin', 'ADMIN');
      const admin = await h.login('admin');
      for (const name of ['A', 'B']) {
        const u = await h.createUser(`p${name}`, 'PLAYER');
        const t = await h.call(admin, 'POST', '/api/admin/teams', { name: `Equipe ${name}`, memberIds: [u] });
        teamIds.push(t.json.teamId);
      }
      const create = (size: number) =>
        h.call(fac, 'POST', '/api/matches', { title: 'x', teamIds, config: { maxAttackWaveSize: size } });
      expect((await create(0)).status).toBe(400);
      expect((await create(6)).status).toBe(400);
      expect((await create(1)).status).toBe(201);
      expect((await create(5)).status).toBe(201);
    } finally {
      await h.cleanup();
    }
  });
});
