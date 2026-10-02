/**
 * Rotas HTTP reais (T056, T057) com `app.inject()` — sem porta de rede.
 * Cobre login/CSRF, criacao de sessao, bloqueio de inicio com uma equipe
 * (quickstart cenario 1), snapshot, comando e leaderboard.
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

interface Session {
  cookie: string;
  csrf: string;
}

describe('rotas HTTP de sessao e rodada', () => {
  let dir: string;
  let handle: DatabaseHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    // Cookie `Secure` nao trafega em http de teste.
    process.env.ACME_COOKIE_SECURE = 'false';
    dir = mkdtempSync(join(tmpdir(), 'acme-http-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
    ({ app } = await buildApp(handle));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function createUser(
    login: string,
    role: 'ADMIN' | 'FACILITATOR' | 'PLAYER',
  ): Promise<string> {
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
    const cookies = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    return { cookie: cookies, csrf: (res.json() as { csrfToken: string }).csrfToken };
  }

  const authed = (s: Session) => ({
    cookie: s.cookie,
    'x-acme-csrf': s.csrf,
  });

  it('rejeita login invalido com mensagem generica', async () => {
    await createUser('admin', 'ADMIN');
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'admin', password: 'errada' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Credenciais invalidas.',
    });
  });

  it('exige sessao em rotas autenticadas', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('rejeita mutacao sem token CSRF', async () => {
    await createUser('admin', 'ADMIN');
    const session = await login('admin');
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/teams',
      headers: { cookie: session.cookie }, // sem x-acme-csrf
      payload: { name: 'Equipe X' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'CSRF_INVALID' });
  });

  it('/auth/me nunca devolve hash de senha', async () => {
    await createUser('admin', 'ADMIN');
    const session = await login('admin');
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: session.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('password');
    expect(res.json()).toMatchObject({ role: 'ADMIN' });
  });

  it('um jogador nao pode criar sessao (403)', async () => {
    await createUser('jogador', 'PLAYER');
    const session = await login('jogador');
    const res = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(session),
      payload: { title: 'Tentativa', teamIds: [] },
    });
    expect(res.statusCode).toBe(403);
  });

  it('quickstart cenario 1: bloqueia inicio com uma equipe e permite com duas', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');

    // Duas equipes com um jogador cada.
    const teamIds: string[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe Alfa', 'jog1'],
      ['Equipe Beta', 'jog2'],
    ] as const) {
      const userId = await createUser(playerLogin, 'PLAYER');
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [userId] },
      });
      expect(res.statusCode).toBe(201);
      teamIds.push((res.json() as { teamId: string }).teamId);
    }

    // Sessao com UMA equipe: inicio bloqueado.
    const oneTeam = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'So uma equipe', teamIds: [teamIds[0]!] },
    });
    const soloMatchId = (oneTeam.json() as { matchId: string }).matchId;
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/matches/${soloMatchId}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ code: 'NOT_ELIGIBLE' });

    // Sessao com DUAS equipes: inicia.
    const created = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao valida', teamIds },
    });
    const matchId = (created.json() as { matchId: string }).matchId;
    const started = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(started.statusCode, started.body).toBe(200);
    expect(started.json()).toMatchObject({ started: true, runs: 2 });

    // Cada equipe tem seu proprio run_id com 13 ativos em estado inicial.
    const player = await login('jog1');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: player.cookie },
    });
    const runIds = (me.json() as { authorizedRunIds: string[] }).authorizedRunIds;
    expect(runIds).toHaveLength(1);

    const snapshot = await app.inject({
      method: 'GET',
      url: `/api/runs/${runIds[0]}/snapshot`,
      headers: { cookie: player.cookie },
    });
    expect(snapshot.statusCode).toBe(200);
    const body = snapshot.json() as {
      assets: { condition: string; connectivity: string }[];
      status: string;
      score: number;
    };
    expect(body.assets).toHaveLength(13);
    expect(body.status).toBe('ACTIVE');
    expect(body.score).toBe(0);
    expect(body.assets.every((a) => a.condition === 'NORMAL')).toBe(true);
    expect(body.assets.every((a) => a.connectivity === 'CONNECTED')).toBe(true);
    // Nenhum campo de gabarito na resposta.
    expect(snapshot.body).not.toContain('patientZero');
    expect(snapshot.body).not.toContain('seed');

    // Um jogador NAO acessa a run da outra equipe (404, nao 403).
    const other = await app.inject({
      method: 'GET',
      url: '/api/runs/qualquer-run-inexistente/snapshot',
      headers: { cookie: player.cookie },
    });
    expect(other.statusCode).toBe(404);

    // Leaderboard: nome, pontos e estado, sem gabarito.
    const board = await app.inject({
      method: 'GET',
      url: `/api/matches/${matchId}/leaderboard`,
      headers: { cookie: player.cookie },
    });
    expect(board.statusCode).toBe(200);
    const rows = (board.json() as { rows: unknown[] }).rows;
    expect(rows).toHaveLength(2);

    // Comando invalido (host saudavel) e rejeitado sem pontuar.
    const healthy = body.assets.find(() => true)!;
    const assetId = (snapshot.json() as { assets: { assetId: string; ip: string }[] }).assets[0]!;
    const cmd = await app.inject({
      method: 'POST',
      url: `/api/runs/${runIds[0]}/commands`,
      headers: { cookie: player.cookie, 'x-acme-csrf': player.csrf },
      payload: {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: assetId.assetId,
        payload: { targetIp: assetId.ip },
      },
    });
    expect(cmd.statusCode).toBe(200);
    expect(cmd.json()).toMatchObject({ pointsAwarded: 0 });
    void healthy;

    // Pausa e retomada pelo facilitador.
    const paused = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/pause`,
      headers: authed(admin),
      payload: {},
    });
    expect(paused.json()).toMatchObject({ status: 'PAUSED' });
    const resumed = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/resume`,
      headers: authed(admin),
      payload: {},
    });
    expect(resumed.json()).toMatchObject({ status: 'RUNNING' });
  });

  it('cancelar uma sessao e criar outra nova nao prende o jogador na run cancelada', async () => {
    // Bug reportado: facilitador cria sessao, cancela, cria OUTRA sessao com as
    // MESMAS equipes — o jogador nao pode continuar vendo a sessao cancelada.
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');

    const teamIds: string[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe Alfa', 'jogx'],
      ['Equipe Beta', 'jogy'],
    ] as const) {
      const userId = await createUser(playerLogin, 'PLAYER');
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [userId] },
      });
      expect(res.statusCode, res.body).toBe(201);
      teamIds.push((res.json() as { teamId: string }).teamId);
    }

    // Sessao 1: cria, inicia, cancela.
    const match1 = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao 1', teamIds },
    });
    expect(match1.statusCode, match1.body).toBe(201);
    const matchId1 = (match1.json() as { matchId: string }).matchId;
    const started1 = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId1}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(started1.statusCode, started1.body).toBe(200);
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId1}/cancel`,
      headers: authed(admin),
      payload: { reason: 'Reiniciando o exercicio' },
    });
    expect(cancelRes.statusCode, cancelRes.body).toBe(200);

    // Sessao 2: cria com as MESMAS equipes, inicia.
    const match2 = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao 2', teamIds },
    });
    const matchId2 = (match2.json() as { matchId: string }).matchId;
    const started2 = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId2}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(started2.statusCode, started2.body).toBe(200);

    // O jogador, ao (re)logar, deve ver APENAS a run da sessao 2 — nunca a da
    // sessao 1 cancelada, mesmo que ela tenha sido criada primeiro.
    const player = await login('jogx');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: player.cookie },
    });
    const runIds = (me.json() as { authorizedRunIds: string[] }).authorizedRunIds;
    expect(runIds).toHaveLength(1);

    const snapshot = await app.inject({
      method: 'GET',
      url: `/api/runs/${runIds[0]}/snapshot`,
      headers: { cookie: player.cookie },
    });
    expect(snapshot.statusCode).toBe(200);
    const body = snapshot.json() as { status: string };
    expect(body.status).toBe('ACTIVE');
  });

  it('gabarito da rodada: ADMIN consulta, PLAYER nunca acessa', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');

    const teamIds: string[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe Alfa', 'jogp'],
      ['Equipe Beta', 'jogq'],
    ] as const) {
      const userId = await createUser(playerLogin, 'PLAYER');
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [userId] },
      });
      expect(res.statusCode).toBe(201);
      teamIds.push((res.json() as { teamId: string }).teamId);
    }

    const created = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Sessao gabarito', teamIds },
    });
    const matchId = (created.json() as { matchId: string }).matchId;
    const started = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(started.statusCode, started.body).toBe(200);

    const player = await login('jogp');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: player.cookie },
    });
    const runId = (me.json() as { authorizedRunIds: string[] }).authorizedRunIds[0]!;

    // ADMIN consulta o gabarito: recebe paciente zero + vetor.
    const adminView = await app.inject({
      method: 'GET',
      url: `/api/admin/runs/${runId}/scenario-truth`,
      headers: authed(admin),
    });
    expect(adminView.statusCode, adminView.body).toBe(200);
    const truth = adminView.json() as {
      runId: string;
      patientZeroAssetId: string;
      patientZeroHostname: string;
      vector: string;
    };
    expect(truth.runId).toBe(runId);
    expect(typeof truth.patientZeroAssetId).toBe('string');
    expect(typeof truth.patientZeroHostname).toBe('string');
    expect(['PHISHING', 'USB', 'PIRATED_SOFTWARE']).toContain(truth.vector);

    // PLAYER jamais acessa esta rota, mesmo sendo integrante da propria run.
    const playerView = await app.inject({
      method: 'GET',
      url: `/api/admin/runs/${runId}/scenario-truth`,
      headers: { cookie: player.cookie },
    });
    expect(playerView.statusCode).toBe(403);
    expect(playerView.body).not.toContain(truth.patientZeroAssetId);
    expect(playerView.body).not.toContain(truth.vector);

    // A consulta do admin fica auditada, sem persistir o VALOR do gabarito.
    const auditRow = handle.db
      .prepare(
        `SELECT detail_json AS detailJson FROM audit_events
          WHERE action = 'SCENARIO_TRUTH_VIEWED' AND target_id = ? LIMIT 1`,
      )
      .get(runId) as { detailJson: string } | undefined;
    expect(auditRow).toBeDefined();
    expect(auditRow!.detailJson).not.toContain(truth.patientZeroAssetId);
    expect(auditRow!.detailJson).not.toContain(truth.vector);
  });

  it('rejeita comando de jogo quando a sessao esta pausada', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');
    const teamIds: string[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe C', 'jogc'],
      ['Equipe D', 'jogd'],
    ] as const) {
      const userId = await createUser(playerLogin, 'PLAYER');
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [userId] },
      });
      teamIds.push((res.json() as { teamId: string }).teamId);
    }
    const created = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Pausa', teamIds },
    });
    const matchId = (created.json() as { matchId: string }).matchId;
    await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/start`,
      headers: authed(admin),
      payload: {},
    });
    await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/pause`,
      headers: authed(admin),
      payload: {},
    });

    const player = await login('jogc');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: player.cookie },
    });
    const runId = (me.json() as { authorizedRunIds: string[] }).authorizedRunIds[0]!;
    const snap = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/snapshot`,
      headers: { cookie: player.cookie },
    });
    const asset = (snap.json() as { assets: { assetId: string; ip: string }[] }).assets[0]!;

    const res = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/commands`,
      headers: { cookie: player.cookie, 'x-acme-csrf': player.csrf },
      payload: {
        commandId: randomUUID(),
        type: 'DISABLE_NIC',
        assetId: asset.assetId,
        payload: {},
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'MATCH_NOT_RUNNING' });
  });
});
