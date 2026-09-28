/**
 * T041 — idempotencia de comando (FR-065, SC-005).
 *
 * Retry do mesmo commandId + mesmo payload devolve o recibo original sem novo
 * efeito, INCLUSIVE apos o encerramento da rodada. Mesmo commandId com payload
 * diferente e conflito 409.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  startTwoTeamMatch,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const FIRST_ALERT = DEFAULT_CADENCE.firstAlertMs;

describe('T041 idempotencia de comando', () => {
  let h: Harness;
  let match: StartedMatch;

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
  });

  afterEach(() => h.cleanup());

  it('retry identico devolve o mesmo recibo sem pontuar de novo', () => {
    advanceTo(h, match, FIRST_ALERT);
    const target = assetInAlert(h, match.teamA.runId);
    expect(target).toBeDefined();

    h.setGameTime(match.matchId, FIRST_ALERT + 2000);
    const commandId = randomUUID();
    const envelope = {
      commandId,
      type: 'FIREWALL_BLOCK' as const,
      assetId: target!.assetId,
      payload: { targetIp: target!.ip },
    };
    const ctx = {
      runId: match.teamA.runId,
      matchId: match.matchId,
      actorId: match.teamA.players[0]!,
    };

    const first = h.dispatcher.dispatch(envelope, ctx);
    expect(first.result).toBe('CONTAINED');
    expect(first.pointsAwarded).toBe(10);

    const second = h.dispatcher.dispatch(envelope, ctx);
    expect(second).toEqual(first);

    // A pontuacao total continua 10, nao 20.
    expect(h.repo.projectScore(match.teamA.runId)).toBe(10);
    const scoreRows = h.handle.db
      .prepare('SELECT COUNT(*) AS c FROM score_events WHERE run_id = ?')
      .get(match.teamA.runId) as { c: number };
    expect(scoreRows.c).toBe(1);
  });

  it('mesmo commandId com payload diferente e rejeitado como conflito 409', () => {
    advanceTo(h, match, FIRST_ALERT);
    const target = assetInAlert(h, match.teamA.runId)!;
    h.setGameTime(match.matchId, FIRST_ALERT + 2000);

    const commandId = randomUUID();
    const ctx = {
      runId: match.teamA.runId,
      matchId: match.matchId,
      actorId: match.teamA.players[0]!,
    };
    h.dispatcher.dispatch(
      {
        commandId,
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      ctx,
    );

    expect(() =>
      h.dispatcher.dispatch(
        {
          commandId,
          type: 'FIREWALL_BLOCK',
          assetId: target.assetId,
          payload: { targetIp: '10.10.99.99' },
        },
        ctx,
      ),
    ).toThrowError(/COMMAND_ID_CONFLICT|conteudo diferente/i);
  });

  it('retry do mesmo comando funciona mesmo apos o encerramento da rodada', () => {
    advanceTo(h, match, FIRST_ALERT);
    const target = assetInAlert(h, match.teamA.runId)!;
    h.setGameTime(match.matchId, FIRST_ALERT + 2000);

    const commandId = randomUUID();
    const envelope = {
      commandId,
      type: 'DISABLE_NIC' as const,
      assetId: target.assetId,
      payload: {} as Record<string, never>,
    };
    const ctx = {
      runId: match.teamA.runId,
      matchId: match.matchId,
      actorId: match.teamA.players[0]!,
    };
    const original = h.dispatcher.dispatch(envelope, ctx);
    expect(original.pointsAwarded).toBe(5);

    // Encerra a rodada da equipe A.
    h.handle.db
      .prepare("UPDATE match_teams SET status = 'TIMEOUT', ended_at_game_ms = ? WHERE id = ?")
      .run(DEFAULT_CADENCE.roundDurationMs, match.teamA.runId);

    const retry = h.dispatcher.dispatch(envelope, ctx);
    expect(retry).toEqual(original);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(5);
  });

  it('CREATE_FILE e idempotente e nao duplica o arquivo virtual', () => {
    h.setGameTime(match.matchId, 5000);
    const snapshot = h.snapshots.buildSnapshot(match.teamA.runId);
    const pc = snapshot.assets.find((a) => a.role === 'BUSINESS_PC' && !a.protected)!;

    const envelope = {
      commandId: randomUUID(),
      type: 'CREATE_FILE' as const,
      assetId: pc.assetId,
      payload: { name: 'minhas-notas' },
    };
    const ctx = {
      runId: match.teamA.runId,
      matchId: match.matchId,
      actorId: match.teamA.players[0]!,
    };

    const first = h.dispatcher.dispatch(envelope, ctx);
    const second = h.dispatcher.dispatch(envelope, ctx);
    expect(first.result).toBe('FILE_CREATED');
    expect(second).toEqual(first);

    const count = h.handle.db
      .prepare(
        'SELECT COUNT(*) AS c FROM virtual_files WHERE asset_id = ? AND normalized_name = ?',
      )
      .get(pc.assetId, 'minhas-notas') as { c: number };
    expect(count.c).toBe(1);
  });

  it('recibos distintos com commandIds distintos pontuam ativos distintos', () => {
    advanceTo(h, match, FIRST_ALERT);
    const firstTarget = assetInAlert(h, match.teamA.runId)!;
    h.setGameTime(match.matchId, FIRST_ALERT + 1000);
    const ctx = {
      runId: match.teamA.runId,
      matchId: match.matchId,
      actorId: match.teamA.players[0]!,
    };
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: firstTarget.assetId,
        payload: { targetIp: firstTarget.ip },
      },
      ctx,
    );

    const secondAlert = FIRST_ALERT + DEFAULT_CADENCE.alertIntervalMs;
    advanceTo(h, match, secondAlert);
    const secondTarget = assetInAlert(h, match.teamA.runId)!;
    h.setGameTime(match.matchId, secondAlert + 1000);
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'DISABLE_NIC',
        assetId: secondTarget.assetId,
        payload: {} as Record<string, never>,
      },
      ctx,
    );

    // 10 (firewall) + 5 (NIC) = 15
    expect(h.repo.projectScore(match.teamA.runId)).toBe(15);
  });
});
