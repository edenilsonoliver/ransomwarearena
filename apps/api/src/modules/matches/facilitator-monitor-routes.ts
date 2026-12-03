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
 *   vetor, ordem de alvos, arquivo vencedor) NAO e exposto aqui.
 *
 * Este arquivo tambem registra `GET /api/admin/runs/:runId/scenario-truth`,
 * que E EXATAMENTE a excecao citada acima: consulta administrativa explicita
 * ao gabarito de uma run especifica, para ADMIN ou FACILITATOR atribuido a
 * sessao, usada quando quem conduz o exercicio precisa conferir/confirmar a
 * resposta correta do desafio de diagnostico do SIEM. Cada consulta e
 * auditada (`SCENARIO_TRUTH_VIEWED`) sem persistir o VALOR do gabarito na
 * trilha (ver `redactDetail`).
 */
import type { FastifyInstance } from 'fastify';
import { RESPONSE_FIELD_ALLOWLIST, type MatchStatus, type RunStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuditLog } from '../audit/audit-log.js';
import { AuthGuard, forbidden, notFound, project, projectUnguarded } from '../identity/auth-middleware.js';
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
  const audit = new AuditLog(deps.handle);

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
          `SELECT mt.id AS runId, mt.team_name_snapshot AS teamName, mt.status, mt.score,
                  mt.ended_at_game_ms AS endedAtGameMs, t.color AS teamColor
             FROM match_teams mt
             LEFT JOIN teams t ON t.id = mt.team_id
            WHERE mt.match_id = ?
            ORDER BY mt.team_name_snapshot`,
        )
        .all(id) as {
        runId: string;
        teamName: string;
        status: RunStatus;
        score: number;
        endedAtGameMs: number | null;
        teamColor: string | null;
      }[]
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

      // ERP especificamente (a "joia da coroa"): criptografado = derrota.
      const erp = deps.handle.db
        .prepare(`SELECT condition FROM assets WHERE run_id = ? AND role = 'ERP'`)
        .get(run.runId) as { condition: string } | undefined;
      const erpEncrypted = erp?.condition === 'ENCRYPTED';

      // Diagnostico resolvido: booleano apenas (sem ler o gabarito em si — o
      // mesmo padrao ja usado por `investigation-routes.ts`/FR-069).
      const diagnosisSolved =
        (deps.handle.db
          .prepare(
            `SELECT 1 AS ok FROM investigation_attempts
              WHERE run_id = ? AND is_correct = 1 LIMIT 1`,
          )
          .get(run.runId) as { ok: number } | undefined) !== undefined;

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
          teamColor: run.teamColor ?? '#59DCE8',
          status: run.status,
          score: run.score,
          assetsSummary,
          erpEncrypted,
          diagnosisSolved,
          // Tempo de jogo em que a rodada terminou (null enquanto esta em
          // andamento): o modo telao usa para destacar quem concluiu antes.
          endedAtGameMs: run.endedAtGameMs,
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

  /**
   * Gabarito de uma run especifica (paciente zero + vetor), para ADMIN ou
   * FACILITATOR atribuido a sessao daquela run. Nunca reutiliza `project()`
   * (que bloqueia estes campos por design para DTOs de jogador) — usa
   * `projectUnguarded` com a allowlist dedicada `ADMIN.scenarioTruth`.
   */
  app.get('/api/admin/runs/:runId/scenario-truth', async (request) => {
    const user = guard.requireRole(request, 'FACILITATOR');
    const { runId } = request.params as { runId: string };

    const run = deps.handle.db
      .prepare(
        `SELECT mt.id AS runId, mt.match_id AS matchId, mt.team_name_snapshot AS teamName
           FROM match_teams mt WHERE mt.id = ?`,
      )
      .get(runId) as { runId: string; matchId: string; teamName: string } | undefined;
    if (!run) throw notFound();

    if (user.role === 'FACILITATOR') {
      const assigned = deps.handle.db
        .prepare('SELECT 1 AS ok FROM match_facilitators WHERE match_id = ? AND user_id = ?')
        .get(run.matchId, user.userId) as { ok: number } | undefined;
      if (!assigned) throw forbidden();
    }

    const scenario = deps.handle.db
      .prepare(
        `SELECT rs.patient_zero_asset_id AS patientZeroAssetId,
                rs.vector AS vector,
                a.hostname AS patientZeroHostname
           FROM run_scenarios rs
           JOIN assets a ON a.id = rs.patient_zero_asset_id
          WHERE rs.run_id = ?`,
      )
      .get(runId) as
      | { patientZeroAssetId: string; vector: string; patientZeroHostname: string }
      | undefined;
    if (!scenario) throw notFound();

    audit.record({
      actorId: user.userId,
      action: 'SCENARIO_TRUTH_VIEWED',
      targetType: 'run',
      targetId: runId,
      detail: { matchId: run.matchId, teamName: run.teamName },
    });

    return projectUnguarded(
      {
        runId: run.runId,
        teamName: run.teamName,
        patientZeroAssetId: scenario.patientZeroAssetId,
        patientZeroHostname: scenario.patientZeroHostname,
        vector: scenario.vector,
      },
      RESPONSE_FIELD_ALLOWLIST.ADMIN.scenarioTruth,
    );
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
