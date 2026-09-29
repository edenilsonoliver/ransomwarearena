/**
 * T078 — permissoes por papel (FR-005, rest-api.md).
 *
 * Matriz verificada nas rotas reais via `app.inject()`:
 *   ADMIN        -> contas, equipes, sessoes, monitor de qualquer sessao
 *   FACILITATOR  -> le equipes, cria/gerencia SUAS sessoes, monitor das suas
 *   PLAYER       -> nada de /admin/*, nem criacao de sessao
 *
 * Tambem verifica que a negacao vem ANTES da validacao de schema (403, nunca um
 * 400 que revele que o corpo foi lido) e que nenhum DTO administrativo vaza
 * campos de gabarito ou hash de senha.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../apps/api/src/app.js';
import { openAndMigrate, type DatabaseHandle } from '../../../apps/api/src/db/connection.js';
import { hashPassword } from '../../../apps/api/src/modules/identity/password.js';

const PASSWORD = 'senha-de-teste-123';
type Role = 'ADMIN' | 'FACILITATOR' | 'PLAYER';

interface Session {
  cookie: string;
  csrf: string;
}

describe('permissoes por papel', () => {
  let dir: string;
  let handle: DatabaseHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.ACME_COOKIE_SECURE = 'false';
    dir = mkdtempSync(join(tmpdir(), 'acme-roles-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
    ({ app } = await buildApp(handle));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function createUser(login: string, role: Role): Promise<string> {
    const id = randomUUID();
    const now = new Date().toISOString();
    handle.db
      .prepare(
        `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                            must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      )
      .run(id, login, login, await hashPassword(PASSWORD), role, now, now);
    return id;
  }

  async function login(loginName: string): Promise<Session> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: loginName, password: PASSWORD },
    });
    expect(res.statusCode, res.body).toBe(200);
    return {
      cookie: res.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      csrf: (res.json() as { csrfToken: string }).csrfToken,
    };
  }

  const authed = (s: Session) => ({ cookie: s.cookie, 'x-acme-csrf': s.csrf });

  it('sem sessao, toda rota administrativa responde 401', async () => {
    for (const url of ['/api/admin/users', '/api/admin/teams']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it('PLAYER nao acessa nenhuma rota /admin/* (403)', async () => {
    await createUser('jogador', 'PLAYER');
    const s = await login('jogador');

    const reads = ['/api/admin/users', '/api/admin/teams'];
    for (const url of reads) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: s.cookie } });
      expect(res.statusCode, url).toBe(403);
    }

    const creates: [string, unknown][] = [
      [
        '/api/admin/users',
        { displayName: 'X', login: 'xxx', password: PASSWORD, role: 'PLAYER' },
      ],
      ['/api/admin/teams', { name: 'Equipe pirata' }],
      ['/api/matches', { title: 'Tentativa', teamIds: [] }],
    ];
    for (const [url, payload] of creates) {
      const res = await app.inject({ method: 'POST', url, headers: authed(s), payload });
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('nega por papel ANTES de validar o schema do corpo', async () => {
    await createUser('jogador', 'PLAYER');
    const s = await login('jogador');
    // Corpo deliberadamente invalido: a resposta deve ser 403, nunca 400.
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(s),
      payload: { lixo: true },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('FACILITATOR le equipes mas nao cadastra contas nem equipes', async () => {
    await createUser('facilitador', 'FACILITATOR');
    const s = await login('facilitador');

    const readTeams = await app.inject({
      method: 'GET',
      url: '/api/admin/teams',
      headers: { cookie: s.cookie },
    });
    expect(readTeams.statusCode, readTeams.body).toBe(200);

    const readUsers = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: s.cookie },
    });
    expect(readUsers.statusCode).toBe(403);

    const createTeam = await app.inject({
      method: 'POST',
      url: '/api/admin/teams',
      headers: authed(s),
      payload: { name: 'Equipe do facilitador' },
    });
    expect(createTeam.statusCode).toBe(403);

    const createUserRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(s),
      payload: { displayName: 'X', login: 'xxx', password: PASSWORD, role: 'PLAYER' },
    });
    expect(createUserRes.statusCode).toBe(403);
  });

  it('ADMIN cadastra contas, equipes e sessoes', async () => {
    await createUser('admin', 'ADMIN');
    const s = await login('admin');

    const user = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(s),
      payload: { displayName: 'Jogador 1', login: 'jog1', password: PASSWORD, role: 'PLAYER' },
    });
    expect(user.statusCode, user.body).toBe(201);
    const userId = (user.json() as { userId: string }).userId;

    const team = await app.inject({
      method: 'POST',
      url: '/api/admin/teams',
      headers: authed(s),
      payload: { name: 'Equipe Alfa', memberIds: [userId] },
    });
    expect(team.statusCode, team.body).toBe(201);
    const dto = team.json() as { teamId: string; members: { userId: string }[] };
    expect(dto.members.map((m) => m.userId)).toEqual([userId]);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/admin/teams/${dto.teamId}`,
      headers: authed(s),
      payload: { memberIds: [] },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    expect((patched.json() as { members: unknown[] }).members).toHaveLength(0);
    // A associacao foi encerrada, nao apagada: o historico permanece.
    const history = handle.db
      .prepare('SELECT COUNT(*) AS c FROM team_memberships WHERE team_id = ?')
      .get(dto.teamId) as { c: number };
    expect(Number(history.c)).toBe(1);
  });

  it('monitor privado: PLAYER 403, facilitador nao atribuido 403, atribuido 200', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');
    await createUser('outro-facilitador', 'FACILITATOR');
    const intruder = await login('outro-facilitador');
    await createUser('jogador', 'PLAYER');
    const player = await login('jogador');

    // Duas equipes com um jogador cada, e uma sessao criada pelo admin.
    const teamIds: string[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe Alfa', 'jog1'],
      ['Equipe Beta', 'jog2'],
    ] as const) {
      const u = await app.inject({
        method: 'POST',
        url: '/api/admin/users',
        headers: authed(admin),
        payload: {
          displayName: playerLogin,
          login: playerLogin,
          password: PASSWORD,
          role: 'PLAYER',
        },
      });
      expect(u.statusCode, u.body).toBe(201);
      const t = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [(u.json() as { userId: string }).userId] },
      });
      expect(t.statusCode, t.body).toBe(201);
      teamIds.push((t.json() as { teamId: string }).teamId);
    }

    const match = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao monitorada', teamIds },
    });
    expect(match.statusCode, match.body).toBe(201);
    const matchId = (match.json() as { matchId: string }).matchId;

    const asPlayer = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}/monitor`,
      headers: { cookie: player.cookie },
    });
    expect(asPlayer.statusCode).toBe(403);

    const asIntruder = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}/monitor`,
      headers: { cookie: intruder.cookie },
    });
    expect(asIntruder.statusCode).toBe(403);

    const asOwner = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}/monitor`,
      headers: { cookie: admin.cookie },
    });
    expect(asOwner.statusCode, asOwner.body).toBe(200);
    const view = asOwner.json() as {
      status: string;
      eligibility: { eligible: boolean };
      lobby: unknown[];
    };
    expect(view.status).toBe('LOBBY');
    expect(view.eligibility.eligible).toBe(true);
    expect(view.lobby).toHaveLength(2);

    // O monitor nunca carrega gabarito nem hash de senha.
    for (const forbidden of [
      'patientZero',
      'patient_zero',
      'vector',
      'seed',
      'truth',
      'password_hash',
      'isWinningFile',
    ]) {
      expect(asOwner.body, forbidden).not.toContain(forbidden);
    }
  });

  it('jogador ve a sessao em lobby pela equipe, antes do start (FR-010)', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');

    const u = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: { displayName: 'Joana', login: 'joana', password: PASSWORD, role: 'PLAYER' },
    });
    expect(u.statusCode, u.body).toBe(201);
    const playerId = (u.json() as { userId: string }).userId;

    const teamIds: string[] = [];
    for (const [name, members] of [
      ['Equipe Alfa', [playerId]],
      ['Equipe Beta', [] as string[]],
    ] as const) {
      const t = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name, memberIds: members },
      });
      expect(t.statusCode, t.body).toBe(201);
      teamIds.push((t.json() as { teamId: string }).teamId);
    }

    const match = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao em lobby', teamIds },
    });
    expect(match.statusCode, match.body).toBe(201);
    const matchId = (match.json() as { matchId: string }).matchId;

    // A sessao aparece para o jogador embora `match_participants` ainda esteja
    // vazio (ela so e preenchida no start atomico).
    const player = await login('joana');
    const list = await app.inject({
      method: 'GET',
      url: '/api/matches',
      headers: { cookie: player.cookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect((list.json() as { matches: { matchId: string }[] }).matches).toEqual([
      expect.objectContaining({ matchId, status: 'LOBBY' }),
    ]);

    // E ele consegue confirmar prontidao no lobby.
    const ready = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/ready`,
      headers: authed(player),
      payload: { rulesAckVersion: 'v1' },
    });
    expect(ready.statusCode, ready.body).toBe(200);

    // O facilitador ve a prontidao refletida no monitor.
    const monitor = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}/monitor`,
      headers: { cookie: admin.cookie },
    });
    const view = monitor.json() as {
      lobby: { teamName: string; members: { displayName: string; ready: boolean }[] }[];
    };
    const alfa = view.lobby.find((t) => t.teamName === 'Equipe Alfa')!;
    expect(alfa.members).toEqual([expect.objectContaining({ displayName: 'Joana', ready: true })]);
  });

  it('monitor de sessao inexistente responde 404', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');
    const res = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${randomUUID()}/monitor`,
      headers: { cookie: admin.cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('PATCH de usuario inexistente responde 404 e nao cria nada', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${randomUUID()}`,
      headers: authed(admin),
      payload: { active: false },
    });
    expect(res.statusCode).toBe(404);
  });
});
