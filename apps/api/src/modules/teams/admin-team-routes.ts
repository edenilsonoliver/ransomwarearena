/**
 * Rotas administrativas de equipes (T081) — contracts/rest-api.md, FR-006.
 *
 *   GET   /api/admin/teams
 *   POST  /api/admin/teams
 *   PATCH /api/admin/teams/:id   (dados da equipe e composicao vigente)
 *
 * Leitura: FACILITATOR+ (precisa listar equipes para montar uma sessao).
 * Escrita: ADMIN (o cadastro e responsabilidade do administrador, FR-005).
 *
 * `memberIds` substitui a composicao VIGENTE: quem sai tem `left_at` preenchido
 * em vez de ter a linha apagada — o historico de participacao e preservado.
 */
import type { FastifyInstance } from 'fastify';
import {
  createTeamBodySchema,
  patchTeamBodySchema,
  RESPONSE_FIELD_ALLOWLIST,
} from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, HttpError, project } from '../identity/auth-middleware.js';
import { DeactivationService } from '../identity/deactivation-service.js';
import type { SessionService } from '../identity/session-service.js';
import { TeamsService } from './teams-service.js';

export interface AdminTeamRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

export function registerAdminTeamRoutes(app: FastifyInstance, deps: AdminTeamRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const teams = new TeamsService(deps.handle);
  const deactivation = new DeactivationService(deps.handle, deps.sessions);

  const toDto = (teamId: string): Record<string, unknown> => {
    const team = teams.get(teamId);
    if (!team) throw new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');
    return project(
      { ...team, members: teams.members(teamId) },
      RESPONSE_FIELD_ALLOWLIST.ADMIN.team,
    );
  };

  app.get('/api/admin/teams', async (request) => {
    guard.requireRole(request, 'FACILITATOR');
    return { teams: teams.list().map((t) => toDto(t.teamId)) };
  });

  app.post(
    '/api/admin/teams',
    {
      schema: { body: createTeamBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request, reply) => {
      guard.requireRole(request, 'ADMIN');
      const body = request.body as { name: string; color?: string; memberIds?: string[] };
      // Tudo ou nada: se um integrante ja pertence a outra equipe, a equipe nao nasce.
      const team = deps.handle.transaction(() => {
        const created = teams.create({
          name: body.name,
          ...(body.color ? { color: body.color } : {}),
        });
        for (const userId of new Set(body.memberIds ?? [])) {
          assertActiveUser(deps.handle, userId);
          teams.addMember(created.teamId, userId);
        }
        return created;
      });
      return reply.code(201).send(toDto(team.teamId));
    },
  );

  app.patch(
    '/api/admin/teams/:id',
    {
      schema: { body: patchTeamBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'ADMIN');
      },
    },
    async (request) => {
      guard.requireRole(request, 'ADMIN');
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        color?: string;
        active?: boolean;
        anonymize?: boolean;
        memberIds?: string[];
      };
      const current = teams.get(id);
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');

      if (body.anonymize === true) {
        deactivation.anonymizeTeam(id);
        return toDto(id);
      }

      if (body.name !== undefined || body.color !== undefined) {
        const name = body.name?.trim() ?? current.name;
        if (name.length === 0) throw new HttpError(400, 'INVALID_NAME', 'Nome de equipe vazio.');
        const clash = deps.handle.db
          .prepare('SELECT 1 AS ok FROM teams WHERE name = ? AND id <> ?')
          .get(name, id) as { ok: number } | undefined;
        if (clash) throw new HttpError(409, 'TEAM_EXISTS', 'Ja existe uma equipe com esse nome.');
        deps.handle.db
          .prepare('UPDATE teams SET name = ?, color = ?, updated_at = ? WHERE id = ?')
          .run(name, body.color ?? current.color, new Date().toISOString(), id);
      }

      if (body.memberIds !== undefined) {
        const desired = new Set(body.memberIds);
        for (const userId of desired) assertActiveUser(deps.handle, userId);
        deps.handle.transaction(() => {
          for (const existing of teams.members(id)) {
            if (!desired.has(existing.userId)) teams.removeMember(id, existing.userId);
          }
          for (const userId of desired) teams.addMember(id, userId);
        });
      }

      if (body.active === false) deactivation.deactivateTeam(id);
      else if (body.active === true) deactivation.reactivateTeam(id);

      return toDto(id);
    },
  );
}

/** Uma equipe nao pode receber um usuario inexistente ou desativado. */
function assertActiveUser(handle: DatabaseHandle, userId: string): void {
  const row = handle.db.prepare('SELECT active FROM users WHERE id = ?').get(userId) as
    | { active: number }
    | undefined;
  if (!row) throw new HttpError(400, 'USER_NOT_FOUND', 'Usuario informado nao existe.');
  if (row.active !== 1) {
    throw new HttpError(409, 'USER_INACTIVE', 'Usuario desativado nao pode integrar equipes.');
  }
}
