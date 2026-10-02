/**
 * T093 — `GET /api/matches/:id/results` (contracts/rest-api.md) e o historico
 * agregado de `GET /api/matches/history` (T094).
 *
 * Contrato de `/results`:
 *  - 403 `RESULTS_NOT_PUBLISHED` enquanto o encerramento global nao ocorrer;
 *  - 404 quando a sessao nao existe, ou quando um jogador consulta uma sessao
 *    em que nao participa (nao confirmamos a existencia de sessao alheia);
 *  - 200 apos o encerramento global, com a classificacao final de TODAS as
 *    equipes (dados de placar) e o debriefing da PROPRIA rodada do solicitante.
 *
 * GUARDRAIL (regras nao-negociaveis 2 e 4): a run do debriefing NUNCA vem da
 * URL nem do corpo. Ela e resolvida no servidor a partir de `match_participants`
 * para o usuario autenticado; um facilitador/admin recebe a classificacao com
 * `debriefing: null`, porque nao e membro de equipe. Assim uma equipe nao
 * alcanca o debriefing de outra nem trocando parametros.
 */
import type { FastifyInstance } from 'fastify';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, notFound } from '../identity/auth-middleware.js';
import type { SessionService, SessionUser } from '../identity/session-service.js';
import { assertMatchFacilitator } from '../matches/match-access.js';
import { HistoryService } from './history-service.js';
import { ResultsService } from './results-service.js';

export interface ResultsRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

export function registerResultsRoutes(app: FastifyInstance, deps: ResultsRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const results = new ResultsService(deps.handle);
  const history = new HistoryService(deps.handle);

  /**
   * Historico agregado por equipe/sessao. Rota de FACILITATOR+ (FR-056 fala de
   * "administrador ou facilitador"): a visao cruza equipes e sessoes, o que um
   * jogador nao pode ver. Registrada ANTES de `/matches/:id/...` para que o
   * literal `history` nao seja capturado como `:id`.
   */
  app.get('/api/matches/history', async (request) => {
    const user = guard.requireRole(request, 'FACILITATOR');
    const q = request.query as { teamId?: string; matchId?: string };
    // Facilitador so enxerga o historico das sessoes sob a sua responsabilidade.
    if (q.matchId) assertMatchFacilitator(deps.handle, user, q.matchId);
    const rows = q.teamId ? history.forTeam(q.teamId) : q.matchId ? history.forMatch(q.matchId) : history.all();
    if (user.role === 'ADMIN') return { rows };
    const mine = new Set(
      (
        deps.handle.db
          .prepare('SELECT match_id AS matchId FROM match_facilitators WHERE user_id = ?')
          .all(user.userId) as { matchId: string }[]
      ).map((r) => r.matchId),
    );
    return { rows: rows.filter((r) => mine.has(r.matchId)) };
  });

  app.get('/api/matches/:id/results', async (request) => {
    const user = guard.requireUser(request);
    const { id } = request.params as { id: string };

    // Visibilidade da SESSAO antes de qualquer coisa: 404 para quem nao a ve.
    const runId = resolveOwnRun(deps.handle, user, id);

    // O portao e avaliado dentro de `buildResults` e lanca 403 se fechado.
    return results.buildResults(id, runId);
  });
}

/**
 * Resolve a run do solicitante DENTRO da sessao informada.
 *
 * - PLAYER: precisa ter participado (via `match_participants`); caso contrario
 *   404, sem confirmar se a sessao existe.
 * - FACILITATOR: precisa estar atribuido a sessao; recebe `null` (classificacao
 *   sem debriefing de equipe, porque nao joga).
 * - ADMIN: qualquer sessao existente; tambem `null`.
 */
function resolveOwnRun(
  handle: DatabaseHandle,
  user: SessionUser,
  matchId: string,
): string | null {
  if (user.role === 'PLAYER') {
    const row = handle.db
      .prepare('SELECT run_id AS runId FROM match_participants WHERE match_id = ? AND user_id = ?')
      .get(matchId, user.userId) as { runId: string } | undefined;
    if (!row) throw notFound();
    return row.runId;
  }

  const match = handle.db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId) as
    | { id: string }
    | undefined;
  if (!match) throw notFound();

  if (user.role === 'FACILITATOR') {
    const assigned = handle.db
      .prepare('SELECT 1 AS ok FROM match_facilitators WHERE match_id = ? AND user_id = ?')
      .get(matchId, user.userId) as { ok: number } | undefined;
    if (!assigned) throw notFound();
  }
  return null;
}
