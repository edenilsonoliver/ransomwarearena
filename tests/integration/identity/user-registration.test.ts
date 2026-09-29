/**
 * T077 — cadastro de contas (FR-001 a FR-004) e preservacao de historico (FR-003).
 *
 * Cobre: normalizacao de login (maiusculas/espacos), unicidade, senha temporaria
 * com troca obrigatoria, desativacao com revogacao imediata de sessao, e a
 * proibicao de exclusao fisica que romperia resultados historicos.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../apps/api/src/app.js';
import { openAndMigrate, type DatabaseHandle } from '../../../apps/api/src/db/connection.js';
import { hashPassword, normalizeLogin } from '../../../apps/api/src/modules/identity/password.js';
import { DeactivationService } from '../../../apps/api/src/modules/identity/deactivation-service.js';
import { SessionService } from '../../../apps/api/src/modules/identity/session-service.js';
import { bootstrapFirstAdmin } from '../../../apps/api/src/modules/identity/bootstrap-admin.js';
import { startTwoTeamMatch } from '../harness.js';
import { createHarness, type Harness } from '../harness.js';

const PASSWORD = 'senha-de-teste-123';

interface Session {
  cookie: string;
  csrf: string;
}

describe('cadastro e ciclo de vida de contas', () => {
  let dir: string;
  let handle: DatabaseHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.ACME_COOKIE_SECURE = 'false';
    dir = mkdtempSync(join(tmpdir(), 'acme-reg-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
    ({ app } = await buildApp(handle));
    await app.ready();
    // Administrador inicial pelo mesmo caminho de bootstrap do servidor real.
    process.env.ACME_BOOTSTRAP_LOGIN = 'admin';
    process.env.ACME_BOOTSTRAP_PASSWORD = PASSWORD;
    await bootstrapFirstAdmin(handle);
    // O bootstrap exige troca de senha; aqui ela e liberada para os testes.
    handle.db.prepare('UPDATE users SET must_change_password = 0').run();
  });

  afterEach(async () => {
    await app.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
    delete process.env.ACME_BOOTSTRAP_PASSWORD;
    delete process.env.ACME_BOOTSTRAP_LOGIN;
  });

  async function login(loginName: string, password = PASSWORD): Promise<Session> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: loginName, password },
    });
    expect(res.statusCode, res.body).toBe(200);
    return {
      cookie: res.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      csrf: (res.json() as { csrfToken: string }).csrfToken,
    };
  }

  const authed = (s: Session) => ({ cookie: s.cookie, 'x-acme-csrf': s.csrf });

  it('bootstrap so cria o administrador quando o banco esta vazio', async () => {
    const again = await bootstrapFirstAdmin(handle);
    expect(again.created).toBe(false);
    const count = handle.db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    expect(Number(count.c)).toBe(1);
  });

  it('normaliza o login: sem diferenciacao de maiusculas nem espacos (FR-001)', async () => {
    const admin = await login('admin');
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: {
        displayName: 'Maria Souza',
        login: '  Maria.Souza  ',
        password: PASSWORD,
        role: 'PLAYER',
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ login: 'maria.souza', active: true });

    // O login normalizado autentica em qualquer grafia/espacamento.
    await login('MARIA.SOUZA');
    await login('  maria.souza ');
    expect(normalizeLogin(' MaRia.Souza ')).toBe('maria.souza');
  });

  it('impede login duplicado apos normalizacao', async () => {
    const admin = await login('admin');
    const body = {
      displayName: 'Joao',
      login: 'joao',
      password: PASSWORD,
      role: 'PLAYER' as const,
    };
    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: body,
    });
    expect(first.statusCode).toBe(201);

    const dup = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: { ...body, login: 'JOAO ' },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'LOGIN_TAKEN' });
  });

  it('nunca devolve password_hash em nenhuma resposta administrativa', async () => {
    const admin = await login('admin');
    const list = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: admin.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain('password_hash');
    expect(list.body).not.toContain('passwordHash');
    expect(list.body).not.toContain('scrypt$');
  });

  it('senha temporaria exige troca obrigatoria no proximo acesso (FR-004)', async () => {
    const admin = await login('admin');
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: { displayName: 'Ana', login: 'ana', password: PASSWORD, role: 'PLAYER' },
    });
    const userId = (created.json() as { userId: string }).userId;

    const reset = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${userId}/reset-password`,
      headers: authed(admin),
    });
    expect(reset.statusCode, reset.body).toBe(200);
    const { temporaryPassword } = reset.json() as { temporaryPassword: string };
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(12);

    // A senha antiga deixa de valer; a temporaria vale e sinaliza a troca.
    const old = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'ana', password: PASSWORD },
    });
    expect(old.statusCode).toBe(401);

    const fresh = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'ana', password: temporaryPassword },
    });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json()).toMatchObject({ mustChangePassword: true });
  });

  it('desativacao corta o acesso imediatamente e mantem o cadastro (FR-003)', async () => {
    const admin = await login('admin');
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: { displayName: 'Bruno', login: 'bruno', password: PASSWORD, role: 'PLAYER' },
    });
    const userId = (created.json() as { userId: string }).userId;
    const victim = await login('bruno');

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${userId}`,
      headers: authed(admin),
      payload: { active: false },
    });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json()).toMatchObject({ active: false });

    // Sessao existente cai no mesmo instante.
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: victim.cookie },
    });
    expect(me.statusCode).toBe(401);

    // E o login volta a falhar, com a mesma mensagem generica.
    const relogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'bruno', password: PASSWORD },
    });
    expect(relogin.statusCode).toBe(401);

    // O cadastro continua existindo (nao houve exclusao fisica).
    const still = handle.db.prepare('SELECT active FROM users WHERE id = ?').get(userId);
    expect(still).toMatchObject({ active: 0 });
  });

  it('um administrador nao pode desativar a propria conta', async () => {
    const admin = await login('admin');
    const adminId = (
      handle.db.prepare("SELECT id FROM users WHERE login_normalized = 'admin'").get() as {
        id: string;
      }
    ).id;
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${adminId}`,
      headers: authed(admin),
      payload: { active: false },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'SELF_LOCKOUT' });
  });

  it('anonimiza preservando o vinculo historico', async () => {
    const admin = await login('admin');
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: authed(admin),
      payload: { displayName: 'Carla', login: 'carla', password: PASSWORD, role: 'PLAYER' },
    });
    const userId = (created.json() as { userId: string }).userId;

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${userId}`,
      headers: authed(admin),
      payload: { anonymize: true },
    });
    expect(res.statusCode, res.body).toBe(200);
    const dto = res.json() as { displayName: string; login: string; active: boolean };
    expect(dto.displayName).toBe('Participante anonimizado');
    expect(dto.login).toMatch(/^anon-/);
    expect(dto.active).toBe(false);

    // A linha (e portanto todo vinculo historico por user_id) permanece.
    const row = handle.db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    expect(row).toMatchObject({ id: userId });
    // A conta deixa de ser autenticavel com a senha anterior.
    const relogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'carla', password: PASSWORD },
    });
    expect(relogin.statusCode).toBe(401);
  });
});

describe('impedimento de exclusao fisica que rompe historico (FR-003)', () => {
  let h: Harness;

  beforeEach(async () => {
    h = await createHarness();
  });

  afterEach(() => {
    h.cleanup();
  });

  it('bloqueia a exclusao de usuario e equipe com resultados historicos', async () => {
    const match = startTwoTeamMatch(h);
    const service = new DeactivationService(h.handle, new SessionService(h.handle));
    const playerId = match.teamA.players[0]!;

    expect(service.userHasHistory(playerId)).toBe(true);
    expect(() => service.deleteUser(playerId)).toThrowError(/historicos/);
    expect(service.teamHasHistory(match.teamA.teamId)).toBe(true);
    expect(() => service.deleteTeam(match.teamA.teamId)).toThrowError(/historicos/);

    // A alternativa oferecida — desativacao — funciona e preserva o registro.
    expect(service.deactivateUser(playerId)).toMatchObject({ active: false });
    expect(service.deactivateTeam(match.teamA.teamId)).toMatchObject({ active: false });
    expect(
      h.handle.db.prepare('SELECT COUNT(*) AS c FROM match_participants WHERE user_id = ?').get(playerId),
    ).toMatchObject({ c: 1 });
  });

  it('permite excluir um cadastro recem-criado sem historico', async () => {
    const service = new DeactivationService(h.handle, new SessionService(h.handle));
    const orphan = h.createUser('digitado-errado');
    const team = h.teams.create({ name: 'Equipe descartavel' });

    expect(service.userHasHistory(orphan)).toBe(false);
    service.deleteUser(orphan);
    service.deleteTeam(team.teamId);
    expect(h.handle.db.prepare('SELECT 1 FROM users WHERE id = ?').get(orphan)).toBeUndefined();
    expect(h.handle.db.prepare('SELECT 1 FROM teams WHERE id = ?').get(team.teamId)).toBeUndefined();
  });

  it('anonimizar equipe preserva o nome congelado no resultado historico', async () => {
    const match = startTwoTeamMatch(h);
    const service = new DeactivationService(h.handle, new SessionService(h.handle));
    const before = h.handle.db
      .prepare('SELECT team_name_snapshot AS n FROM match_teams WHERE id = ?')
      .get(match.teamA.runId) as { n: string };

    service.anonymizeTeam(match.teamA.teamId);

    const after = h.handle.db
      .prepare('SELECT team_name_snapshot AS n FROM match_teams WHERE id = ?')
      .get(match.teamA.runId) as { n: string };
    expect(after.n).toBe(before.n);
    const team = h.teams.get(match.teamA.teamId)!;
    expect(team.name).toMatch(/^Equipe anon-/);
    expect(team.active).toBe(false);
  });

  it('nao aceita usuario desativado como integrante de equipe', async () => {
    const service = new DeactivationService(h.handle, new SessionService(h.handle));
    // A validacao de integrante vive na rota PATCH; aqui garantimos a base:
    // um usuario desativado nao aparece como elegivel para a equipe.
    const team = h.teams.create({ name: 'Equipe Gama' });
    const user = h.createUser('inativo');
    h.teams.addMember(team.teamId, user);
    expect(h.teams.eligiblePlayers(team.teamId)).toHaveLength(1);
    service.deactivateUser(user);
    expect(h.teams.eligiblePlayers(team.teamId)).toHaveLength(0);
  });

  it('hashPassword nunca devolve a senha em claro', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(hash).not.toContain(PASSWORD);
  });
});
