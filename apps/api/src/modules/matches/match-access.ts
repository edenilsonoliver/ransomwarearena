/**
 * Quem pode ver ou operar uma SESSAO (match).
 *
 * Regras, sempre derivadas do banco (nunca do cliente):
 *  - ADMIN: qualquer sessao;
 *  - FACILITATOR: apenas as sessoes sob sua responsabilidade (`match_facilitators`);
 *  - PLAYER: apenas a sessao em que e participante, ou que escalou a sua equipe
 *    vigente (o lobby precisa ser visivel antes do start atomico).
 *
 * Sessao inexistente → 404. Quem nao enxerga a sessao: jogador recebe 404 (nao
 * confirmamos a existencia de sessao alheia); facilitador recebe 403, como nas
 * demais rotas administrativas.
 */
import type { DatabaseHandle } from '../../db/connection.js';
import { forbidden, notFound } from '../identity/auth-middleware.js';
import type { SessionUser } from '../identity/session-service.js';

export function matchExists(handle: DatabaseHandle, matchId: string): boolean {
  return (
    handle.db.prepare('SELECT 1 AS ok FROM matches WHERE id = ?').get(matchId) !== undefined
  );
}

export function isAssignedFacilitator(
  handle: DatabaseHandle,
  userId: string,
  matchId: string,
): boolean {
  return (
    handle.db
      .prepare('SELECT 1 AS ok FROM match_facilitators WHERE match_id = ? AND user_id = ?')
      .get(matchId, userId) !== undefined
  );
}

/** Participante da sessao, ou integrante vigente de uma das equipes escaladas nela. */
export function isMatchMember(handle: DatabaseHandle, userId: string, matchId: string): boolean {
  const participant = handle.db
    .prepare('SELECT 1 AS ok FROM match_participants WHERE match_id = ? AND user_id = ?')
    .get(matchId, userId);
  if (participant) return true;
  return (
    handle.db
      .prepare(
        `SELECT 1 AS ok
           FROM match_teams mt
           JOIN team_memberships tm ON tm.team_id = mt.team_id
          WHERE mt.match_id = ? AND tm.user_id = ? AND tm.left_at IS NULL`,
      )
      .get(matchId, userId) !== undefined
  );
}

/** Operar o ciclo de vida (iniciar/pausar/retomar/cancelar): facilitador atribuido ou admin. */
export function assertMatchFacilitator(
  handle: DatabaseHandle,
  user: SessionUser,
  matchId: string,
): void {
  if (!matchExists(handle, matchId)) throw notFound();
  if (user.role === 'ADMIN') return;
  if (!isAssignedFacilitator(handle, user.userId, matchId)) throw forbidden();
}

/** Ver a sessao (detalhes, placar): admin, facilitador atribuido ou membro. */
export function assertMatchVisible(
  handle: DatabaseHandle,
  user: SessionUser,
  matchId: string,
): void {
  if (!matchExists(handle, matchId)) throw notFound();
  if (user.role === 'ADMIN') return;
  if (user.role === 'FACILITATOR') {
    if (!isAssignedFacilitator(handle, user.userId, matchId)) throw forbidden();
    return;
  }
  if (!isMatchMember(handle, user.userId, matchId)) throw notFound();
}

/** Confirmar prontidao: so quem integra a sessao, seja qual for o papel da conta. */
export function assertMatchMember(
  handle: DatabaseHandle,
  user: SessionUser,
  matchId: string,
): void {
  if (!matchExists(handle, matchId)) throw notFound();
  if (!isMatchMember(handle, user.userId, matchId)) throw notFound();
}
