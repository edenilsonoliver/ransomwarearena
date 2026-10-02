/**
 * `POST /api/admin/users/import` — importacao de contas em lote por CSV.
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

describe('importacao de contas por CSV', () => {
  let dir: string;
  let handle: DatabaseHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.ACME_COOKIE_SECURE = 'false';
    dir = mkdtempSync(join(tmpdir(), 'acme-import-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
    ({ app } = await buildApp(handle));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function createUser(login: string, role: 'ADMIN' | 'FACILITATOR' | 'PLAYER') {
    const now = new Date().toISOString();
    handle.db
      .prepare(
        `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                            must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      )
      .run(randomUUID(), login, login, await hashPassword(PASSWORD), role, now, now);
  }

  async function headersFor(login: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login, password: PASSWORD },
    });
    expect(res.statusCode, res.body).toBe(200);
    return {
      cookie: res.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      'x-acme-csrf': (res.json() as { csrfToken: string }).csrfToken,
    };
  }

  const importCsv = async (headers: Record<string, string>, csv: string) =>
    app.inject({ method: 'POST', url: '/api/admin/users/import', headers, payload: { csv } });

  it('cria contas, equipes novas e vinculos; as contas conseguem entrar', async () => {
    await createUser('admin', 'ADMIN');
    const h = await headersFor('admin');

    const res = await importCsv(
      h,
      'nome;login;senha;papel;equipe\n' +
        'Ana;ana;senha-forte-ana;jogador;Vermelha\n' +
        'Bia;bia;senha-forte-bia;jogador;vermelha\n' +
        'Caio;caio;senha-forte-caio;facilitador;\n',
    );
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { users: { login: string; team: string | null }[]; createdTeams: string[] };
    expect(body.users.map((u) => u.login)).toEqual(['ana', 'bia', 'caio']);
    expect(body.createdTeams).toEqual(['Vermelha']);
    expect(res.body).not.toContain('senha-forte');

    const team = handle.db.prepare("SELECT id FROM teams WHERE name = 'Vermelha'").get() as { id: string };
    const members = handle.db
      .prepare('SELECT COUNT(*) AS n FROM team_memberships WHERE team_id = ? AND left_at IS NULL')
      .get(team.id) as { n: number };
    expect(members.n).toBe(2);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'ana', password: 'senha-forte-ana' },
    });
    expect(login.statusCode).toBe(200);

    // A auditoria registra a origem, nunca a senha.
    const audit = handle.db.prepare('SELECT detail_json FROM audit_events').all() as {
      detail_json: string | null;
    }[];
    expect(audit.some((a) => a.detail_json?.includes('CSV_IMPORT'))).toBe(true);
    expect(audit.some((a) => a.detail_json?.includes('senha-forte'))).toBe(false);
  });

  it('usa equipe ja existente sem criar duplicata', async () => {
    await createUser('admin', 'ADMIN');
    const h = await headersFor('admin');
    await app.inject({ method: 'POST', url: '/api/admin/teams', headers: h, payload: { name: 'Azul' } });

    const res = await importCsv(h, 'nome;login;senha;equipe\nAna;ana;senha-forte-ana;AZUL\n');
    expect(res.statusCode, res.body).toBe(201);
    expect((res.json() as { createdTeams: string[] }).createdTeams).toEqual([]);
    const n = handle.db.prepare('SELECT COUNT(*) AS n FROM teams').get() as { n: number };
    expect(n.n).toBe(1);
  });

  it('tudo ou nada: uma linha invalida impede toda a importacao', async () => {
    await createUser('admin', 'ADMIN');
    const h = await headersFor('admin');

    const res = await importCsv(
      h,
      'nome;login;senha;equipe\nAna;ana;senha-forte-ana;Verde\nAdmin 2;ADMIN;senha-forte-x;\n',
    );
    expect(res.statusCode).toBe(400);
    const body = res.json() as { code: string; errors: { line: number; message: string }[] };
    expect(body.code).toBe('CSV_INVALID');
    expect(body.errors).toEqual([{ line: 3, message: 'login "admin" ja existe' }]);

    const users = handle.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
    const teams = handle.db.prepare('SELECT COUNT(*) AS n FROM teams').get() as { n: number };
    expect(users.n).toBe(1);
    expect(teams.n).toBe(0);
  });

  it('e exclusiva do administrador', async () => {
    await createUser('facil', 'FACILITATOR');
    const h = await headersFor('facil');
    const res = await importCsv(h, 'nome;login;senha\nAna;ana;senha-forte-ana\n');
    expect(res.statusCode).toBe(403);
  });
});
