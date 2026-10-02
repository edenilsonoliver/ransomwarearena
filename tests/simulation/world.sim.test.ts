/**
 * Fumaca da infraestrutura da simulacao: relogio falso + HTTP + WebSocket +
 * scheduler real + reinicio do servidor funcionam juntos.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flushIo } from './client.js';
import { T0, World } from './world.js';

describe('infraestrutura da simulacao', () => {
  let world: World;

  beforeAll(async () => {
    world = await World.create({ seedA: 'smoke-A', seedB: 'smoke-B' });
    await world.enterLobby();
    await world.start();
  });

  afterAll(async () => {
    await world.close();
  });

  it('o relogio falso controla o tempo de jogo com precisao de ms', () => {
    expect(world.gameTime()).toBe(0);
    world.setWall(world.startedAtWall + 12_345);
    expect(world.gameTime()).toBe(12_345);
    expect(Date.now()).toBe(T0 + 90_000 + 12_345);
  });

  it('o scheduler real dispara o primeiro alerta no instante planejado', async () => {
    world.setWall(world.startedAtWall + 44_999);
    world.tick();
    const before = world.handle.db
      .prepare("SELECT COUNT(*) AS c FROM assets WHERE condition = 'ALERT'")
      .get() as { c: number };
    expect(before.c).toBe(0);

    world.setWall(world.startedAtWall + 45_000);
    world.tick();
    const after = world.handle.db
      .prepare("SELECT run_id, COUNT(*) AS c FROM assets WHERE condition = 'ALERT' GROUP BY run_id")
      .all() as { run_id: string; c: number }[];
    // Cada equipe tem a sua 1a onda: de 1 a 3 ativos em alerta, e so.
    expect(after).toHaveLength(2);
    for (const row of after) {
      expect(row.c).toBeGreaterThanOrEqual(1);
      expect(row.c).toBeLessThanOrEqual(3);
    }
    expect(world.advanceErrors).toEqual([]);
  });

  it('o jogador recebe os eventos por WebSocket (replay + CLOCK_SYNC)', async () => {
    const a1 = world.teams.A.players[0]!;
    await a1.openWs(world.teams.A.runId, 0);
    await flushIo();
    const types = a1.events.map((e) => e.type);
    expect(types).toContain('RUN_STARTED');
    expect(types).toContain('ASSET_ALERT_STARTED');
    expect(a1.clockSyncs).toHaveLength(1);
    // O time A nunca recebe eventos do time B.
    expect(a1.events.every((e) => e.runId === world.teams.A.runId)).toBe(true);
  });

  it('um evento novo chega ao vivo pelo WS', async () => {
    const a1 = world.teams.A.players[0]!;
    const seen = a1.events.length;
    // Sem acao do time: o alerta expira e o host e criptografado em +15 s.
    world.setWall(world.startedAtWall + 45_000 + 15_000);
    world.tick();
    await flushIo();
    expect(a1.events.length).toBeGreaterThan(seen);
    expect(a1.events.some((e) => e.type === 'ASSET_ENCRYPTED')).toBe(true);
  });

  it('o reinicio do servidor pausa a partida e preserva o tempo de jogo', async () => {
    const before = world.gameTime();
    await world.restart();
    expect(world.matchStatus()).toBe('PAUSED');
    expect(world.gameTime()).toBe(before);

    // Sessoes sobrevivem ao reinicio (estao no banco).
    const a1 = world.teams.A.players[0]!;
    const snap = await a1.call('GET', `/api/runs/${world.teams.A.runId}/snapshot`);
    expect(snap.status).toBe(200);
    expect(snap.json.matchStatus).toBe('PAUSED');

    // O facilitador retoma e o relogio volta a andar.
    const resumed = await world.facilitator.call('POST', `/api/matches/${world.matchId}/resume`);
    expect(resumed.status).toBe(200);
    world.setWall(Date.now() + 5_000);
    expect(world.gameTime()).toBe(before + 5_000);
  });
});
