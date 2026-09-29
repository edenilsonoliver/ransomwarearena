/**
 * Monitor privado do facilitador (T083) — `GET /api/admin/matches/:id/monitor`.
 *
 * Visao agregada de acompanhamento de sala: por equipe, o estado da run, a
 * pontuacao, um resumo de ativos e quem confirmou prontidao.
 *
 * Limites deliberados (rest-api.md, FR-005):
 * - rota administrativa, fisicamente separada das rotas de jogo, com DTO
 *   proprio (`RESPONSE_FIELD_ALLOWLIST.FACILITATOR.monitor`) — nada e
 *   reaproveitado do serializador de jogador;
 * - um FACILITATOR so ve as sessoes atribuidas a ele em `match_facilitators`;
 *   um ADMIN ve qualquer uma; um PLAYER recebe 403;
 * - o resumo e AGREGADO por condicao. O gabarito da rodada (paciente zero,
 *   vetor, ordem de alvos, arquivo vencedor) NAO e exposto aqui: a leitura de
 *   gabarito em area privada e da fase de debriefing (US4), fora deste escopo.
 */
import type { FastifyInstance } from 'fastify';
import { RESPONSE_FIELD_ALLOWLIST, type MatchStatus, type RunStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, forbidden, project } from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import { MatchLifecycle } from './match-lifecycle.js';

export interface FacilitatorMonitorDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

interface AssetsSummary {
  total: number;
  normal: number;
  alert: number;
  encrypted: number;
  isolated: number;
}

export function registerFacilitatorMonitorRoutes(
  app: FastifyInstance,
  deps: FacilitatorMonitorDeps,
): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const lifecycle = new MatchLifecycle(deps.handle);

  app.get('/api/admin/matches/:id/monitor', async (request) => {
    const user = guard.requireRole(request, 'FACILITATOR');
    const { id } = request.params as { id: string };
    const match = lifecycle.get(id); // 404 se nao existir

    if (user.role === 'FACILITATOR') {
      const assigned = deps.handle.db
        .prepare('SELECT 1 AS ok FROM match_facilitators WHERE match_id = ? AND user_id = ?')
        .get(id, user.userId) as { ok: number } | undefined;
      if (!assigned) throw forbidden();
    }

    const runs = (
      deps.handle.db
        .prepare(
          `SELECT id AS runId, team_name_snapshot AS teamName, status, score
             FROM match_teams WHERE match_id = ? ORDER BY team_name_snapshot`,
        )
        .all(id) as { runId: string; teamName: string; status: RunStatus; score: number }[]
    ).map((run) => {
      const summary = deps.handle.db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN condition = 'NORMAL' THEN 1 ELSE 0 END) AS normal,
                  SUM(CASE WHEN condition = 'ALERT' THEN 1 ELSE 0 END) AS alert,
                  SUM(CASE WHEN condition = 'ENCRYPTED' THEN 1 ELSE 0 END) AS encrypted,
                  SUM(CASE WHEN connectivity <> 'CONNECTED' THEN 1 ELSE 0 END) AS isolated
             FROM assets WHERE run_id = ?`,
        )
        .get(run.runId) as Record<string, number | null>;

      const assetsSummary: AssetsSummary = {
        total: Number(summary.total ?? 0),
        normal: Number(summary.normal ?? 0),
        alert: Number(summary.alert ?? 0),
        encrypted: Number(summary.encrypted ?? 0),
        isolated: Number(summary.isolated ?? 0),
      };

      const participants = deps.handle.db
        .prepare(
          `SELECT user_id AS userId, display_name_snapshot AS displayName,
                  CASE WHEN ready_at IS NULL THEN 0 ELSE 1 END AS ready
             FROM match_participants WHERE run_id = ? ORDER BY display_name_snapshot`,
        )
        .all(run.runId) as { userId: string; displayName: string; ready: number }[];

      return project(
        {
          runId: run.runId,
          teamName: run.teamName,
          status: run.status,
          score: run.score,
          assetsSummary,
          participants: participants.map((p) => ({
            userId: p.userId,
            displayName: p.displayName,
            ready: p.ready === 1,
          })),
        },
        RESPONSE_FIELD_ALLOWLIST.FACILITATOR.monitor,
      );
    });

    // Antes do start atomico ainda nao existe `match_participants`: o lobby
    // mostra a composicao prevista a partir das associacoes vigentes de equipe.
    const lobby =
      match.status === 'DRAFT' || match.status === 'LOBBY'
        ? lobbyPreview(deps.handle, id, match.teamIds)
        : [];

    return {
      matchId: match.matchId,
      title: match.title,
      status: match.status as MatchStatus,
      eligibility: lifecycle.startEligibility(id),
      runs,
      lobby,
    };
  });
}

/** Composicao prevista + prontidao ja registrada em auditoria (pre-start). */
function lobbyPreview(
  handle: DatabaseHandle,
  matchId: string,
  teamIds: string[],
): { teamId: string; teamName: string; members: { userId: string; displayName: string; ready: boolean }[] }[] {
  return teamIds.map((teamId) => {
    const team = handle.db.prepare('SELECT name FROM teams WHERE id = ?').get(teamId) as
      | { name: string }
      | undefined;
    const members = (
      handle.db
        .prepare(
          `SELECT u.id AS userId, u.display_name AS displayName
             FROM team_memberships tm JOIN users u ON u.id = tm.user_id
            WHERE tm.team_id = ? AND tm.left_at IS NULL AND u.active = 1
            ORDER BY u.display_name`,
        )
        .all(teamId) as { userId: string; displayName: string }[]
    ).map((m) => ({
      ...m,
      ready:
        (handle.db
          .prepare(
            `SELECT 1 AS ok FROM audit_events
              WHERE action = 'LOBBY_READY' AND target_id = ? AND actor_id = ? LIMIT 1`,
          )
          .get(matchId, m.userId) as { ok: number } | undefined) !== undefined,
    }));
    return { teamId, teamName: team?.name ?? 'Equipe', members };
  });
}
