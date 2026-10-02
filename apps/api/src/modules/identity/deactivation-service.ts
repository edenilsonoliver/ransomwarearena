/**
 * Desativacao e anonimizacao de contas e equipes (T082) — FR-003.
 *
 * Regra central: NAO existe exclusao fisica de usuario ou equipe que participou
 * de alguma sessao. O historico (`match_participants`, `match_teams`,
 * `audit_events`) e a evidencia do treinamento e nao pode ser rompido.
 * A alternativa oferecida e a desativacao logica (`active = 0`) e, quando o
 * pedido e de remocao de dados pessoais, a anonimizacao: o vinculo historico
 * permanece, mas os identificadores pessoais sao substituidos por um pseudonimo
 * estavel derivado do id — irreversivel e sem colisao com logins reais.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError } from './auth-middleware.js';
import { hashPassword } from './password.js';
import type { SessionService } from './session-service.js';

export interface DeactivationResult {
  id: string;
  active: boolean;
  anonymized: boolean;
}

/** Prefixo reservado: `login_normalized` real nunca comeca por isto. */
const ANON_PREFIX = 'anon-';

export class DeactivationService {
  constructor(
    private readonly handle: DatabaseHandle,
    private readonly sessions: SessionService,
  ) {}

  // --- Usuarios ---

  /** True se o usuario ja aparece em qualquer registro historico de sessao. */
  userHasHistory(userId: string): boolean {
    const row = this.handle.db
      .prepare(
        `SELECT 1 AS ok FROM match_participants WHERE user_id = ?
          UNION ALL
         SELECT 1 AS ok FROM match_facilitators WHERE user_id = ?
          LIMIT 1`,
      )
      .get(userId, userId) as { ok: number } | undefined;
    return row !== undefined;
  }

  /**
   * Bloqueia a exclusao fisica de um usuario com historico. Sem historico, a
   * remocao e permitida (um cadastro errado recem-criado pode ser apagado).
   */
  deleteUser(userId: string): void {
    this.requireUser(userId);
    if (this.userHasHistory(userId)) {
      throw new HttpError(
        409,
        'HISTORY_PRESERVED',
        'Usuario possui resultados historicos: use desativacao ou anonimizacao.',
      );
    }
    this.handle.transaction(() => {
      this.sessions.revokeAllForUser(userId);
      this.handle.db.prepare('DELETE FROM team_memberships WHERE user_id = ?').run(userId);
      this.handle.db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
      this.handle.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });
  }

  /** Desativacao logica: acesso cai imediatamente, historico intacto (FR-003). */
  deactivateUser(userId: string): DeactivationResult {
    this.requireUser(userId);
    this.handle.transaction(() => {
      this.handle.db
        .prepare('UPDATE users SET active = 0, updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), userId);
      // Sessao vigente e revogada no mesmo commit: nada de janela de acesso.
      this.sessions.revokeAllForUser(userId);
      // Encerra as associacoes vigentes de equipe, preservando o historico.
      this.handle.db
        .prepare(
          'UPDATE team_memberships SET left_at = ? WHERE user_id = ? AND left_at IS NULL',
        )
        .run(new Date().toISOString(), userId);
    });
    return { id: userId, active: false, anonymized: false };
  }

  reactivateUser(userId: string): DeactivationResult {
    this.requireUser(userId);
    this.handle.db
      .prepare('UPDATE users SET active = 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), userId);
    return { id: userId, active: true, anonymized: false };
  }

  /**
   * Anonimizacao: substitui nome e login por um pseudonimo derivado do id e
   * invalida a senha com um hash aleatorio descartado. Implica desativacao.
   * Os registros historicos continuam apontando para o mesmo `user_id`.
   */
  async anonymizeUser(userId: string): Promise<DeactivationResult> {
    this.requireUser(userId);
    const pseudonym = `${ANON_PREFIX}${userId.replace(/-/g, '').slice(0, 12)}`;
    // Senha aleatoria nunca revelada: a conta deixa de ser autenticavel.
    const deadHash = await hashPassword(randomUUID());
    this.handle.transaction(() => {
      this.handle.db
        .prepare(
          `UPDATE users
              SET display_name = ?, login_normalized = ?, password_hash = ?,
                  active = 0, must_change_password = 0, updated_at = ?
            WHERE id = ?`,
        )
        .run(
          'Participante anonimizado',
          pseudonym,
          deadHash,
          new Date().toISOString(),
          userId,
        );
      this.sessions.revokeAllForUser(userId);
      this.handle.db
        .prepare('UPDATE team_memberships SET left_at = ? WHERE user_id = ? AND left_at IS NULL')
        .run(new Date().toISOString(), userId);
    });
    return { id: userId, active: false, anonymized: true };
  }

  // --- Equipes ---

  teamHasHistory(teamId: string): boolean {
    const row = this.handle.db
      .prepare('SELECT 1 AS ok FROM match_teams WHERE team_id = ? LIMIT 1')
      .get(teamId) as { ok: number } | undefined;
    return row !== undefined;
  }

  deleteTeam(teamId: string): void {
    this.requireTeam(teamId);
    if (this.teamHasHistory(teamId)) {
      throw new HttpError(
        409,
        'HISTORY_PRESERVED',
        'Equipe possui resultados historicos: use desativacao ou anonimizacao.',
      );
    }
    this.handle.transaction(() => {
      this.handle.db.prepare('DELETE FROM team_memberships WHERE team_id = ?').run(teamId);
      this.handle.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
    });
  }

  deactivateTeam(teamId: string): DeactivationResult {
    this.requireTeam(teamId);
    this.handle.db
      .prepare('UPDATE teams SET active = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), teamId);
    return { id: teamId, active: false, anonymized: false };
  }

  reactivateTeam(teamId: string): DeactivationResult {
    this.requireTeam(teamId);
    // Reativar nao pode recriar a dupla pertenca: se algum integrante entrou em
    // outra equipe ativa enquanto esta estava desativada, e preciso resolver antes.
    const clash = this.handle.db
      .prepare(
        `SELECT u.display_name AS displayName, ot.name AS teamName
           FROM team_memberships tm
           JOIN users u ON u.id = tm.user_id
           JOIN team_memberships om ON om.user_id = tm.user_id AND om.left_at IS NULL AND om.team_id <> tm.team_id
           JOIN teams ot ON ot.id = om.team_id AND ot.active = 1
          WHERE tm.team_id = ? AND tm.left_at IS NULL
          LIMIT 1`,
      )
      .get(teamId) as { displayName: string; teamName: string } | undefined;
    if (clash) {
      throw new HttpError(
        409,
        'USER_ALREADY_IN_TEAM',
        `${clash.displayName} ja integra a equipe ativa "${clash.teamName}". Remova-o de uma das equipes antes de reativar.`,
      );
    }
    this.handle.db
      .prepare('UPDATE teams SET active = 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), teamId);
    return { id: teamId, active: true, anonymized: false };
  }

  /**
   * Anonimiza a equipe. `team_name_snapshot` em `match_teams` NAO e alterado:
   * e o nome congelado no momento da sessao e faz parte do resultado historico.
   */
  anonymizeTeam(teamId: string): DeactivationResult {
    this.requireTeam(teamId);
    const pseudonym = `Equipe ${ANON_PREFIX}${teamId.replace(/-/g, '').slice(0, 8)}`;
    this.handle.db
      .prepare('UPDATE teams SET name = ?, active = 0, updated_at = ? WHERE id = ?')
      .run(pseudonym, new Date().toISOString(), teamId);
    return { id: teamId, active: false, anonymized: true };
  }

  private requireUser(userId: string): void {
    const row = this.handle.db.prepare('SELECT 1 AS ok FROM users WHERE id = ?').get(userId) as
      | { ok: number }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');
  }

  private requireTeam(teamId: string): void {
    const row = this.handle.db.prepare('SELECT 1 AS ok FROM teams WHERE id = ?').get(teamId) as
      | { ok: number }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');
  }
}
