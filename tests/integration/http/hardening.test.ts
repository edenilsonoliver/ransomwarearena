/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Regressao das correcoes apontadas pela simulacao 4x4:
 *  - erros de parse do corpo viram 4xx (nunca 500);
 *  - facilitador so opera/ve as sessoes sob a sua responsabilidade;
 *  - jogador so le/confirma prontidao na propria sessao;
 *  - um usuario integra no maximo uma equipe ativa;
 *  - o snapshot nao tem o campo `protected`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpHarness, type HttpHarness, type Session } from '../http-harness.js';

describe('endurecimento da API', () => {
  let h: HttpHarness;
  let admin: Session;
  let fac1: Session;
  let fac2: Session;
  let players: Session[]; // p0,p1 -> equipe A; p2,p3 -> equipe B; p4 -> fora da sessao
  let matchId: string;
  let runA: string;
  let userIds: string[];

  beforeEach(async () => {
    h = await createHttpHarness();
    await h.createUser('admin', 'ADMIN');
    await h.createUser('fac1', 'FACILITATOR');
    await h.createUser('fac2', 'FACILITATOR');
    userIds = [];
    for (let i = 0; i < 5; i += 1) userIds.push(await h.createUser(`p${i}`, 'PLAYER'));

    admin = await h.login('admin');
    fac1 = await h.login('fac1');
    fac2 = await h.login('fac2');
    players = [];
    for (let i = 0; i < 5; i += 1) players.push(await h.login(`p${i}`));

    const teamA = await h.call(admin, 'POST', '/api/admin/teams', {
      name: 'Equipe A',
      memberIds: [userIds[0], userIds[1]],
    });
    const teamB = await h.call(admin, 'POST', '/api/admin/teams', {
      name: 'Equipe B',
      memberIds: [userIds[2], userIds[3]],
    });
    expect(teamA.status).toBe(201);
    const created = await h.call(fac1, 'POST', '/api/matches', {
      title: 'Sessao do facilitador 1',
      teamIds: [teamA.json.teamId, teamB.json.teamId],
    });
    matchId = created.json.matchId;
    const started = await h.call(fac1, 'POST', `/api/matches/${matchId}/start`, {});
    expect(started.status).toBe(200);
    runA = (
      h.handle.db
        .prepare('SELECT id FROM match_teams WHERE match_id = ? AND team_id = ?')
        .get(matchId, teamA.json.teamId) as { id: string }
    ).id;
  });

  afterEach(() => h.cleanup());

  // ---------------------------------------------------------------- erros de parse
  describe('corpo malformado', () => {
    const post = (raw: string) =>
      h.app.inject({
        method: 'POST',
        url: `/api/runs/${runA}/commands`,
        headers: {
          cookie: players[0]!.cookie,
          'x-acme-csrf': players[0]!.csrf,
          'content-type': 'application/json',
        },
        payload: raw,
      });

    it.each([
      ['JSON quebrado', '{bad json'],
      ['corpo vazio', ''],
    ])('%s devolve 400 INVALID_INPUT, nunca 500', async (_label, raw) => {
      const res = await post(raw);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ code: 'INVALID_INPUT', message: 'Entrada invalida.' });
    });
  });

  // ---------------------------------------------------------------- escopo do facilitador
  describe('facilitador so opera as sessoes sob a sua responsabilidade', () => {
    it('um facilitador de fora nao inicia, pausa, retoma nem cancela', async () => {
      for (const [path, body] of [
        ['pause', {}],
        ['resume', {}],
        ['start', {}],
        ['cancel', { reason: 'tentativa indevida' }],
      ] as const) {
        const res = await h.call(fac2, 'POST', `/api/matches/${matchId}/${path}`, body);
        expect(res.status, `${path}: ${res.body}`).toBe(403);
      }
      // A sessao segue intacta.
      const status = h.handle.db.prepare('SELECT status FROM matches WHERE id = ?').get(matchId) as any;
      expect(status.status).toBe('RUNNING');
    });

    it('um facilitador de fora nao ve detalhes, placar nem historico da sessao', async () => {
      expect((await h.call(fac2, 'GET', `/api/matches/${matchId}`)).status).toBe(403);
      expect((await h.call(fac2, 'GET', `/api/matches/${matchId}/leaderboard`)).status).toBe(403);
      expect((await h.call(fac2, 'GET', `/api/matches/history?matchId=${matchId}`)).status).toBe(403);

      const list = await h.call(fac2, 'GET', '/api/matches');
      expect(list.json.matches).toEqual([]);
      const history = await h.call(fac2, 'GET', '/api/matches/history');
      expect(history.json.rows).toEqual([]);
    });

    it('o facilitador atribuido e o admin continuam operando normalmente', async () => {
      expect((await h.call(fac1, 'POST', `/api/matches/${matchId}/pause`, {})).status).toBe(200);
      expect((await h.call(admin, 'POST', `/api/matches/${matchId}/resume`, {})).status).toBe(200);
      expect((await h.call(fac1, 'GET', `/api/matches/${matchId}`)).status).toBe(200);
      expect((await h.call(fac1, 'GET', '/api/matches')).json.matches).toHaveLength(1);
      expect((await h.call(admin, 'GET', '/api/matches')).json.matches).toHaveLength(1);
      expect((await h.call(fac1, 'GET', '/api/matches/history')).json.rows.length).toBeGreaterThan(0);
    });

    it('sessao inexistente devolve 404 (antes de qualquer 403)', async () => {
      const missing = '00000000-0000-4000-8000-000000000000';
      expect((await h.call(fac2, 'POST', `/api/matches/${missing}/pause`, {})).status).toBe(404);
      expect((await h.call(fac1, 'GET', `/api/matches/${missing}`)).status).toBe(404);
    });
  });

  // ---------------------------------------------------------------- escopo do jogador
  describe('jogador so le e confirma prontidao na propria sessao', () => {
    it('jogador de fora nao le a sessao, o placar nem confirma prontidao', async () => {
      const outsider = players[4]!;
      expect((await h.call(outsider, 'GET', `/api/matches/${matchId}`)).status).toBe(404);
      expect((await h.call(outsider, 'GET', `/api/matches/${matchId}/leaderboard`)).status).toBe(404);
      expect((await h.call(outsider, 'POST', `/api/matches/${matchId}/ready`, {})).status).toBe(404);
    });

    it('prontidao em sessao inexistente devolve 404', async () => {
      const res = await h.call(
        players[0]!,
        'POST',
        '/api/matches/00000000-0000-4000-8000-000000000000/ready',
        {},
      );
      expect(res.status).toBe(404);
    });

    it('participantes continuam lendo e confirmando normalmente', async () => {
      const mine = players[0]!;
      expect((await h.call(mine, 'GET', `/api/matches/${matchId}`)).status).toBe(200);
      expect((await h.call(mine, 'GET', `/api/matches/${matchId}/leaderboard`)).status).toBe(200);
      expect((await h.call(mine, 'POST', `/api/matches/${matchId}/ready`, {})).json).toEqual({
        ready: true,
      });
    });
  });

  // ---------------------------------------------------------------- uma equipe por usuario
  describe('um usuario integra no maximo uma equipe ativa', () => {
    const teamNames = async (): Promise<string[]> =>
      ((await h.call(admin, 'GET', '/api/admin/teams')).json.teams as any[]).map((t) => t.name);

    it('criar uma equipe com quem ja integra outra e recusado e a equipe nao nasce', async () => {
      const res = await h.call(admin, 'POST', '/api/admin/teams', {
        name: 'Equipe C',
        memberIds: [userIds[4], userIds[0]], // p0 ja esta na equipe A
      });
      expect(res.status).toBe(409);
      expect(res.json.code).toBe('USER_ALREADY_IN_TEAM');
      expect(res.json.message).toContain('Equipe A');
      expect(await teamNames()).not.toContain('Equipe C'); // tudo ou nada
      // ... e quem nao tinha equipe tambem nao foi escalado pela metade.
      const stray = h.handle.db
        .prepare('SELECT COUNT(*) AS c FROM team_memberships WHERE user_id = ? AND left_at IS NULL')
        .get(userIds[4]) as { c: number };
      expect(stray.c).toBe(0);
    });

    it('escalar em outra equipe via PATCH e recusado; apos sair da primeira, e aceito', async () => {
      const created = await h.call(admin, 'POST', '/api/admin/teams', { name: 'Equipe C' });
      expect(created.status).toBe(201);
      const teamC = created.json.teamId;

      const clash = await h.call(admin, 'PATCH', `/api/admin/teams/${teamC}`, {
        memberIds: [userIds[1]], // p1 esta na equipe A
      });
      expect(clash.status).toBe(409);
      expect(clash.json.code).toBe('USER_ALREADY_IN_TEAM');

      // Tira p1 da equipe A (o historico fica em left_at) e entao entra na C.
      const teamA = ((await h.call(admin, 'GET', '/api/admin/teams')).json.teams as any[]).find(
        (t) => t.name === 'Equipe A',
      );
      await h.call(admin, 'PATCH', `/api/admin/teams/${teamA.teamId}`, { memberIds: [userIds[0]] });
      const ok = await h.call(admin, 'PATCH', `/api/admin/teams/${teamC}`, { memberIds: [userIds[1]] });
      expect(ok.status).toBe(200);

      const rows = h.handle.db
        .prepare('SELECT team_id, left_at FROM team_memberships WHERE user_id = ? ORDER BY joined_at')
        .all(userIds[1]) as { team_id: string; left_at: string | null }[];
      expect(rows).toHaveLength(2); // historico preservado
      expect(rows.filter((r) => r.left_at === null)).toHaveLength(1);
    });

    it('equipe desativada nao impede a entrada em outra, mas reativa-la nao recria a dupla pertenca', async () => {
      const teamA = ((await h.call(admin, 'GET', '/api/admin/teams')).json.teams as any[]).find(
        (t) => t.name === 'Equipe A',
      );
      expect((await h.call(admin, 'PATCH', `/api/admin/teams/${teamA.teamId}`, { active: false })).status).toBe(200);

      const c = await h.call(admin, 'POST', '/api/admin/teams', {
        name: 'Equipe C',
        memberIds: [userIds[0]],
      });
      expect(c.status).toBe(201);

      const reactivate = await h.call(admin, 'PATCH', `/api/admin/teams/${teamA.teamId}`, { active: true });
      expect(reactivate.status).toBe(409);
      expect(reactivate.json.code).toBe('USER_ALREADY_IN_TEAM');
    });

    it('o banco recusa a segunda associacao vigente mesmo sem passar pelo servico (gatilho)', async () => {
      const teams = ((await h.call(admin, 'GET', '/api/admin/teams')).json.teams as any[]);
      const teamB = teams.find((t) => t.name === 'Equipe B');
      expect(() =>
        h.handle.db
          .prepare(
            "INSERT INTO team_memberships (id, team_id, user_id, joined_at) VALUES ('x', ?, ?, 'agora')",
          )
          .run(teamB.teamId, userIds[0]), // p0 esta na equipe A
      ).toThrow(/USER_ALREADY_IN_TEAM/);
    });
  });

  // ---------------------------------------------------------------- snapshot sem protected
  describe('o snapshot nao entrega a resposta', () => {
    it('nenhum ativo tem o campo `protected`, nem no snapshot nem no DTO do ativo', async () => {
      const snap = await h.call(players[0]!, 'GET', `/api/runs/${runA}/snapshot`);
      expect(snap.status).toBe(200);
      for (const asset of snap.json.assets) expect('protected' in asset).toBe(false);
      expect(snap.body).not.toContain('"protected"');

      const one = await h.call(players[0]!, 'GET', `/api/runs/${runA}/assets/${snap.json.assets[0].assetId}`);
      expect(one.status).toBe(200);
      expect('protected' in one.json).toBe(false);
    });

    it('a listagem de arquivos do host continua mostrando o arquivo semente (mantido por decisao)', async () => {
      const truth = h.handle.db
        .prepare('SELECT patient_zero_asset_id AS pz FROM run_scenarios WHERE run_id = ?')
        .get(runA) as { pz: string };
      const files = await h.call(players[0]!, 'GET', `/api/runs/${runA}/assets/${truth.pz}/files`);
      expect(files.status).toBe(200);
      expect((files.json.files as any[]).some((f) => String(f.displayName).toLowerCase() === 'rafua')).toBe(true);
    });
  });
});
