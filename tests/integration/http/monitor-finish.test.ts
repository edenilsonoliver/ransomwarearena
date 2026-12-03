/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Modo telao: o monitor do facilitador informa quando cada rodada terminou
 * (`endedAtGameMs`), para o painel destacar quem concluiu antes do tempo.
 * O dado fica so na rota /admin: o placar do jogador continua com os 5 campos.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpHarness, type HttpHarness, type Session } from '../http-harness.js';

describe('monitor do facilitador — fim da rodada para o modo telao', () => {
  let h: HttpHarness;
  let fac: Session;
  let player: Session;
  let matchId: string;
  let runA: string;
  let runB: string;

  beforeEach(async () => {
    h = await createHttpHarness();
    await h.createUser('admin', 'ADMIN');
    await h.createUser('fac', 'FACILITATOR');
    const p0 = await h.createUser('p0', 'PLAYER');
    const p1 = await h.createUser('p1', 'PLAYER');
    const admin = await h.login('admin');
    fac = await h.login('fac');
    player = await h.login('p0');

    const teamA = await h.call(admin, 'POST', '/api/admin/teams', { name: 'Equipe A', memberIds: [p0] });
    const teamB = await h.call(admin, 'POST', '/api/admin/teams', { name: 'Equipe B', memberIds: [p1] });
    const created = await h.call(fac, 'POST', '/api/matches', {
      title: 'Sessao do telao',
      teamIds: [teamA.json.teamId, teamB.json.teamId],
    });
    matchId = created.json.matchId;
    expect((await h.call(fac, 'POST', `/api/matches/${matchId}/start`, {})).status).toBe(200);
    const idOf = (teamId: string): string =>
      (
        h.handle.db
          .prepare('SELECT id FROM match_teams WHERE match_id = ? AND team_id = ?')
          .get(matchId, teamId) as { id: string }
      ).id;
    runA = idOf(teamA.json.teamId);
    runB = idOf(teamB.json.teamId);
  });

  afterEach(() => h.cleanup());

  const monitorRuns = async (): Promise<Record<string, any>> => {
    const res = await h.call(fac, 'GET', `/api/admin/matches/${matchId}/monitor`);
    expect(res.status).toBe(200);
    return Object.fromEntries((res.json.runs as any[]).map((r) => [r.runId, r]));
  };

  it('rodada em andamento vem com endedAtGameMs = null', async () => {
    const runs = await monitorRuns();
    expect(runs[runA].status).toBe('ACTIVE');
    expect(runs[runA].endedAtGameMs).toBeNull();
    expect(runs[runB].endedAtGameMs).toBeNull();
  });

  it('rodada terminada antes do tempo traz o tempo de jogo do fim; a outra segue null', async () => {
    h.handle.db
      .prepare(
        "UPDATE match_teams SET status = 'WON_PROTECTION', ended_at_game_ms = ?, end_reason = 'PROTECTION_WIN' WHERE id = ?",
      )
      .run(523_000, runA);

    const runs = await monitorRuns();
    expect(runs[runA].status).toBe('WON_PROTECTION');
    expect(runs[runA].endedAtGameMs).toBe(523_000);
    expect(runs[runB].status).toBe('ACTIVE');
    expect(runs[runB].endedAtGameMs).toBeNull();
  });

  it('o placar do jogador nao ganha o campo novo (FR-055: so nome, pontos e estado)', async () => {
    h.handle.db
      .prepare("UPDATE match_teams SET status = 'WON_PROTECTION', ended_at_game_ms = ? WHERE id = ?")
      .run(523_000, runA);

    const res = await h.call(player, 'GET', `/api/matches/${matchId}/leaderboard`);
    expect(res.status).toBe(200);
    const rows = res.json.rows as any[];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        ['lostAssetsCount', 'runId', 'score', 'status', 'teamName'].sort(),
      );
    }
  });
});
