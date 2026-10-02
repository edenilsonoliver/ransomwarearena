/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * WebSocket x ciclo de vida e sessao:
 *  - pausa e retomada chegam como eventos (e ficam no replay), so para rodadas ativas;
 *  - a conexao cai assim que a sessao e revogada (novo login, logout, desativacao).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecoveryService } from '../../../apps/api/src/modules/matches/recovery-service.js';
import { createHttpHarness, settle, waitFor, type HttpHarness, type Session } from '../http-harness.js';

describe('WebSocket: pausa, retomada e sessao', () => {
  let h: HttpHarness;
  let fac: Session;
  let admin: Session;
  let p0: Session; // equipe A
  let p2: Session; // equipe B
  let userIds: string[];
  let matchId: string;
  let runA: string;
  let runB: string;

  beforeEach(async () => {
    h = await createHttpHarness();
    await h.createUser('admin', 'ADMIN');
    await h.createUser('fac', 'FACILITATOR');
    userIds = [];
    for (let i = 0; i < 4; i += 1) userIds.push(await h.createUser(`p${i}`, 'PLAYER'));
    admin = await h.login('admin');
    fac = await h.login('fac');
    p0 = await h.login('p0');
    p2 = await h.login('p2');

    const teamA = await h.call(admin, 'POST', '/api/admin/teams', {
      name: 'Equipe A',
      memberIds: [userIds[0], userIds[1]],
    });
    const teamB = await h.call(admin, 'POST', '/api/admin/teams', {
      name: 'Equipe B',
      memberIds: [userIds[2], userIds[3]],
    });
    const created = await h.call(fac, 'POST', '/api/matches', {
      title: 'Sessao',
      teamIds: [teamA.json.teamId, teamB.json.teamId],
    });
    matchId = created.json.matchId;
    await h.call(fac, 'POST', `/api/matches/${matchId}/start`, {});
    const run = (teamId: string): string =>
      (
        h.handle.db
          .prepare('SELECT id FROM match_teams WHERE match_id = ? AND team_id = ?')
          .get(matchId, teamId) as { id: string }
      ).id;
    runA = run(teamA.json.teamId);
    runB = run(teamB.json.teamId);
  });

  afterEach(() => h.cleanup());

  // ---------------------------------------------------------------- pausa / retomada
  describe('pausa e retomada', () => {
    it('os jogadores recebem MATCH_PAUSED e MATCH_RESUMED, com o tempo de jogo', async () => {
      const a = await h.openWs(p0, runA);
      const b = await h.openWs(p2, runB);

      const paused = await h.call(fac, 'POST', `/api/matches/${matchId}/pause`, {});
      expect(paused.status).toBe(200);
      await settle();
      for (const ws of [a, b]) {
        const ev = ws.events.find((e) => e.type === 'MATCH_PAUSED');
        expect(ev, 'MATCH_PAUSED nao chegou').toBeDefined();
        expect(ev.gameTimeMs).toBe(paused.json.gameTimeMs);
        expect(ev.payload).toEqual({});
      }

      const resumed = await h.call(fac, 'POST', `/api/matches/${matchId}/resume`, {});
      expect(resumed.status).toBe(200);
      await settle();
      for (const ws of [a, b]) {
        const types = ws.events.map((e) => e.type);
        expect(types.indexOf('MATCH_RESUMED')).toBeGreaterThan(types.indexOf('MATCH_PAUSED'));
      }
      a.close();
      b.close();
    });

    it('quem reconecta depois recebe a pausa e a retomada por replay, em ordem', async () => {
      await h.call(fac, 'POST', `/api/matches/${matchId}/pause`, {});
      await h.call(fac, 'POST', `/api/matches/${matchId}/resume`, {});

      const late = await h.openWs(p0, runA, 0);
      const types = late.events.map((e) => e.type);
      expect(types).toEqual(expect.arrayContaining(['MATCH_PAUSED', 'MATCH_RESUMED']));
      expect(types.indexOf('MATCH_PAUSED')).toBeLessThan(types.indexOf('MATCH_RESUMED'));
      // A sequencia continua sem buracos.
      const seqs = late.events.map((e) => e.sequence);
      expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
      late.close();
    });

    it('rodadas ja encerradas nao recebem evento algum depois do fim', async () => {
      h.handle.db
        .prepare("UPDATE match_teams SET status = 'TIMEOUT', ended_at_game_ms = 1 WHERE id = ?")
        .run(runA);
      const before = (h.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(runA) as any).s;

      await h.call(fac, 'POST', `/api/matches/${matchId}/pause`, {});
      const after = (h.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(runA) as any).s;
      const afterB = (h.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(runB) as any).s;
      expect(after).toBe(before); // A (encerrada) nao ganhou evento
      expect(afterB).toBeGreaterThan(0); // B (ativa) ganhou
    });

    it('a recuperacao apos reinicio grava MATCH_PAUSED para quem reconectar', () => {
      const before = (h.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(runA) as any).s;
      const recovered = new RecoveryService(h.handle).recoverInterruptedMatches();
      expect(recovered).toHaveLength(1);
      const events = h.handle.db
        .prepare("SELECT type FROM domain_events WHERE run_id = ? AND sequence > ? ORDER BY sequence")
        .all(runA, before) as { type: string }[];
      expect(events.map((e) => e.type)).toEqual(['MATCH_PAUSED']);
    });
  });

  // ---------------------------------------------------------------- sessao revogada
  describe('a conexao cai quando a sessao deixa de valer', () => {
    it('sem cookie a conexao e encerrada logo no handshake', async () => {
      const ws: any = await (h.app as any).injectWS('/ws');
      let code = 0;
      ws.on('close', (c: number) => {
        code = c;
      });
      await waitFor(() => code !== 0);
      expect(code).toBe(4401);
    });

    it('um segundo login do mesmo usuario derruba o socket da sessao antiga', async () => {
      const old = await h.openWs(p0, runA);
      expect(old.closed).toBeNull();

      const fresh = await h.login('p0'); // revoga a sessao anterior
      await waitFor(() => old.closed !== null);
      expect(old.closed?.code).toBe(4401);

      // A sessao nova abre e mantem o proprio socket.
      const next = await h.openWs(fresh, runA);
      await settle();
      expect(next.closed).toBeNull();
      next.close();
    });

    it('o logout derruba o socket', async () => {
      const ws = await h.openWs(p0, runA);
      const out = await h.call(p0, 'POST', '/api/auth/logout', {});
      expect(out.status).toBeLessThan(300);
      await waitFor(() => ws.closed !== null);
      expect(ws.closed?.code).toBe(4401);
    });

    it('desativar a conta derruba o socket e nenhum evento mais e entregue a ele', async () => {
      const ws = await h.openWs(p0, runA);
      const res = await h.call(admin, 'PATCH', `/api/admin/users/${userIds[0]}`, { active: false });
      expect(res.status).toBe(200);
      await waitFor(() => ws.closed !== null);
      expect(ws.closed?.code).toBe(4401);

      const seen = ws.events.length;
      await h.call(fac, 'POST', `/api/matches/${matchId}/pause`, {});
      await settle();
      expect(ws.events.length).toBe(seen); // nada novo chegou
    });

    it('a conexao de OUTRO usuario nao e afetada', async () => {
      const mine = await h.openWs(p0, runA);
      const theirs = await h.openWs(p2, runB);
      await h.login('p0'); // so o p0 e revogado
      await waitFor(() => mine.closed !== null);
      expect(mine.closed?.code).toBe(4401);
      expect(theirs.closed).toBeNull();
      theirs.close();
    });
  });
});
