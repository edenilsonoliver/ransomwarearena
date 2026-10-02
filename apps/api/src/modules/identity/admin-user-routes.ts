/**
 * Rotas administrativas de contas (T080) — contracts/rest-api.md, FR-001..FR-005.
 *
 *   GET    /api/admin/users
 *   POST   /api/admin/users
 *   PATCH  /api/admin/users/:id
 *   POST   /api/admin/users/:id/reset-password
 *
 * Notas de contrato:
 * - Nao ha autocadastro publico: todas exigem papel ADMIN (FR-002).
 * - A autorizacao roda em `preValidation`, ANTES da validacao de schema, para
 *   que um usuario sem permissao receba 403 e nunca um 400 que revele que o
 *   corpo foi lido (mesmo padrao de `match-routes.ts`).
 * - DTOs passam pela allowlist `RESPONSE_FIELD_ALLOWLIST.ADMIN.user`:
 *   `password_hash` nunca e selecionado nem serializado.
 * - Sao operacoes REST comuns, fora do envelope de comando do motor: nao
 *   carregam `commandId` (a idempotencia relevante aqui e a do proprio verbo
 *   HTTP — PATCH de mesmo corpo converge para o mesmo estado).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  createUserBodySchema,
  patchUserBodySchema,
  RESPONSE_FIELD_ALLOWLIST,
  type UserRole,
} from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuditLog } from '../audit/audit-log.js';
import { AuthGuard, HttpError, project } from './auth-middleware.js';
import { DeactivationService } from './deactivation-service.js';
import {
  generateTemporaryPassword,
  hashPassword,
  normalizeLogin,
} from './password.js';
import type { SessionService } from './session-service.js';
import { UserCsvImporter } from './user-csv-import.js';

export interface AdminUserRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

interface UserRow {
  userId: string;
  displayName: string;
  login: string;
  role: UserRole;
  active: number;
  mustChangePassword: number;
}

/** SELECT unico e explicito: `password_hash` jamais entra na projecao. */
const USER_SELECT = `SELECT id AS userId, display_name AS displayName,
                            login_normalized AS login, role,
                            active, must_change_password AS mustChangePassword
                       FROM users`;

function toDto(row: UserRow): Record<string, unknown> {
  return project(
    {
      userId: row.userId,
      displayName: row.displayName,
      login: row.login,
      role: row.role,
      active: row.active === 1,
      mustChangePassword: row.mustChangePassword === 1,
    },
    RESPONSE_FIELD_ALLOWLIST.ADMIN.user,
  );
}

export function registerAdminUserRoutes(app: FastifyInstance, deps: AdminUserRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const deactivation = new DeactivationService(deps.handle, deps.sessions);
  // Trilha administrativa real (T105/FR-069): sem senha e sem token no detalhe.
  const audit = new AuditLog(deps.handle);

  const readUser = (id: string): UserRow => {
    const row = deps.handle.db.prepare(`${USER_SELECT} WHERE id = ?`).get(id) as
      | UserRow
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');
    return row;
  };

  app.get('/api/admin/users', async (request) => {
    guard.requireRole(request, 'ADMIN');
    const rows = deps.handle.db
      .prepare(`${USER_SELECT} ORDER BY display_name`)
      .all() as UserRow[];
    return { users: rows.map(toDto) };
  });

  app.post(
    '/api/admin/users',
    {
      schema: { body: createUserBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request, reply) => {
      const actor = guard.requireRole(request, 'ADMIN');
      const body = request.body as {
        displayName: string;
        login: string;
        password: string;
        role: UserRole;
      };
      const normalized = normalizeLogin(body.login);
      const taken = deps.handle.db
        .prepare('SELECT 1 AS ok FROM users WHERE login_normalized = ?')
        .get(normalized) as { ok: number } | undefined;
      if (taken) throw new HttpError(409, 'LOGIN_TAKEN', 'Login ja utilizado.');

      const id = randomUUID();
      const now = new Date().toISOString();
      const hash = await hashPassword(body.password);
      deps.handle.db
        .prepare(
          `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                              must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        )
        .run(id, body.displayName.trim(), normalized, hash, body.role, now, now);

      // Detalhe registra login e papel; a senha em claro NUNCA aparece aqui
      // (e `redactDetail` barraria mesmo que alguem a adicionasse por engano).
      audit.record({
        actorId: actor.userId,
        action: 'USER_CREATED',
        targetType: 'user',
        targetId: id,
        detail: { login: normalized, role: body.role },
      });

      return reply.code(201).send(toDto(readUser(id)));
    },
  );

  app.patch(
    '/api/admin/users/:id',
    {
      schema: { body: patchUserBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request) => {
      const actor = guard.requireRole(request, 'ADMIN');
      const { id } = request.params as { id: string };
      const body = request.body as {
        displayName?: string;
        role?: UserRole;
        active?: boolean;
        anonymize?: boolean;
      };
      readUser(id); // 404 antes de qualquer escrita

      // Um administrador nao pode remover o proprio acesso e deixar o sistema
      // sem quem administre — decisao conservadora, nao coberta pelos docs.
      const selfLockout =
        actor.userId === id &&
        (body.active === false || body.anonymize === true || (body.role && body.role !== 'ADMIN'));
      if (selfLockout) {
        throw new HttpError(
          409,
          'SELF_LOCKOUT',
          'Um administrador nao pode desativar, rebaixar ou anonimizar a propria conta.',
        );
      }

      if (body.anonymize === true) {
        await deactivation.anonymizeUser(id);
        audit.record({
          actorId: actor.userId,
          action: 'USER_ANONYMIZED',
          targetType: 'user',
          targetId: id,
        });
        return toDto(readUser(id));
      }

      if (body.displayName !== undefined || body.role !== undefined) {
        const current = readUser(id);
        if (body.role !== undefined && body.role !== current.role) {
          audit.record({
            actorId: actor.userId,
            action: 'USER_ROLE_CHANGED',
            targetType: 'user',
            targetId: id,
            detail: { from: current.role, to: body.role },
          });
        }
        deps.handle.db
          .prepare(
            'UPDATE users SET display_name = ?, role = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            body.displayName?.trim() ?? current.displayName,
            body.role ?? current.role,
            new Date().toISOString(),
            id,
          );
      }

      if (body.active === false) {
        deactivation.deactivateUser(id);
        audit.record({
          actorId: actor.userId,
          action: 'USER_DEACTIVATED',
          targetType: 'user',
          targetId: id,
        });
      } else if (body.active === true) {
        deactivation.reactivateUser(id);
        audit.record({
          actorId: actor.userId,
          action: 'USER_REACTIVATED',
          targetType: 'user',
          targetId: id,
        });
      }

      return toDto(readUser(id));
    },
  );

  /**
   * Importacao de contas em lote por CSV (opcional). Tudo ou nada: com qualquer
   * linha invalida nada e gravado e a resposta 400 lista os erros por linha.
   */
  const importer = new UserCsvImporter(deps.handle);
  app.post(
    '/api/admin/users/import',
    {
      schema: {
        body: {
          type: 'object',
          required: ['csv'],
          additionalProperties: false,
          properties: { csv: { type: 'string', minLength: 1, maxLength: 512_000 } },
        },
      },
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request, reply) => {
      const actor = guard.requireRole(request, 'ADMIN');
      const { csv } = request.body as { csv: string };
      const result = await importer.import(csv, actor.userId);
      if (!result.ok) {
        return reply.code(400).send({
          code: 'CSV_INVALID',
          message: 'O arquivo tem erros; nenhuma conta foi importada.',
          errors: result.errors,
        });
      }
      return reply.code(201).send(result.summary);
    },
  );

  /**
   * Emissao de senha temporaria (FR-004). A senha em claro e devolvida UMA vez
   * ao administrador para entrega ao usuario e nunca persistida nem logada;
   * `must_change_password = 1` forca a troca no proximo acesso.
   */
  app.post(
    '/api/admin/users/:id/reset-password',
    {
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request) => {
      const actor = guard.requireRole(request, 'ADMIN');
      const { id } = request.params as { id: string };
      readUser(id);

      const temporaryPassword = generateTemporaryPassword();
      const hash = await hashPassword(temporaryPassword);
      deps.handle.db
        .prepare(
          `UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ?
            WHERE id = ?`,
        )
        .run(hash, new Date().toISOString(), id);
      // Qualquer sessao aberta com a senha antiga cai imediatamente.
      deps.sessions.revokeAllForUser(id);

      // Registra QUE houve reset e por quem — jamais a senha emitida (FR-069).
      audit.record({
        actorId: actor.userId,
        action: 'PASSWORD_RESET',
        targetType: 'user',
        targetId: id,
        detail: { mustChangePassword: true, sessionsRevoked: true },
      });

      return { userId: id, temporaryPassword, mustChangePassword: true };
    },
  );
}
