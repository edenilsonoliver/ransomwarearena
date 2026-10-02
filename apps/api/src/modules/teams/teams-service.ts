/**
 * Equipes e alocacao de membros (T045) — FR-006.
 *
 * Um usuario pode integrar equipes DIFERENTES ao longo do tempo (o historico fica
 * em `left_at`), mas NUNCA mais de uma equipe ativa ao mesmo tempo: `addMember`
 * recusa quem ja integra outra equipe ativa, e o banco reforca a regra com um
 * gatilho (migration 0007). Em consequencia, ninguem fica escalado em duas
 * equipes da mesma sessao.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError } from '../identity/auth-middleware.js';

export interface TeamRecord {
  teamId: string;
  name: string;
  color: string;
  active: boolean;
}

export interface TeamMember {
  userId: string;
  displayName: string;
}

export class TeamsService {
  constructor(private readonly handle: DatabaseHandle) {}

  create(input: { name: string; color?: string }): TeamRecord {
    const name = input.name.trim();
    if (name.length === 0) throw new HttpError(400, 'INVALID_NAME', 'Nome de equipe vazio.');

    const exists = this.handle.db
      .prepare('SELECT 1 AS ok FROM teams WHERE name = ?')
      .get(name) as { ok: number } | undefined;
    if (exists) throw new HttpError(409, 'TEAM_EXISTS', 'Ja existe uma equipe com esse nome.');

    const teamId = randomUUID();
    const now = new Date().toISOString();
    this.handle.db
      .prepare(
        'INSERT INTO teams (id, name, color, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
      )
      .run(teamId, name, input.color ?? '#59DCE8', now, now);

    return { teamId, name, color: input.color ?? '#59DCE8', active: true };
  }

  list(): TeamRecord[] {
    return (
      this.handle.db
        .prepare('SELECT id, name, color, active FROM teams ORDER BY name')
        .all() as { id: string; name: string; color: string; active: number }[]
    ).map((r) => ({ teamId: r.id, name: r.name, color: r.color, active: r.active === 1 }));
  }

  get(teamId: string): TeamRecord | null {
    const row = this.handle.db
      .prepare('SELECT id, name, color, active FROM teams WHERE id = ?')
      .get(teamId) as { id: string; name: string; color: string; active: number } | undefined;
    if (!row) return null;
    return { teamId: row.id, name: row.name, color: row.color, active: row.active === 1 };
  }

  /** Associa um usuario a uma equipe (associacao vigente: left_at NULL). */
  addMember(teamId: string, userId: string): void {
    const already = this.handle.db
      .prepare(
        'SELECT 1 AS ok FROM team_memberships WHERE team_id = ? AND user_id = ? AND left_at IS NULL',
      )
      .get(teamId, userId) as { ok: number } | undefined;
    if (already) return; // idempotente

    const other = this.otherActiveTeam(userId, teamId);
    if (other) {
      throw new HttpError(
        409,
        'USER_ALREADY_IN_TEAM',
        `${other.displayName} ja integra a equipe "${other.teamName}". Remova-o de la antes de escala-lo em outra equipe.`,
      );
    }

    this.handle.db
      .prepare(
        'INSERT INTO team_memberships (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)',
      )
      .run(randomUUID(), teamId, userId, new Date().toISOString());
  }

  /** Outra equipe ATIVA em que o usuario ja integra (associacao vigente), se houver. */
  otherActiveTeam(
    userId: string,
    exceptTeamId: string,
  ): { teamId: string; teamName: string; displayName: string } | null {
    const row = this.handle.db
      .prepare(
        `SELECT t.id AS teamId, t.name AS teamName, u.display_name AS displayName
           FROM team_memberships tm
           JOIN teams t ON t.id = tm.team_id
           JOIN users u ON u.id = tm.user_id
          WHERE tm.user_id = ? AND tm.left_at IS NULL AND t.active = 1 AND tm.team_id <> ?
          LIMIT 1`,
      )
      .get(userId, exceptTeamId) as
      | { teamId: string; teamName: string; displayName: string }
      | undefined;
    return row ?? null;
  }

  /** Encerra a associacao vigente, preservando o historico. */
  removeMember(teamId: string, userId: string): void {
    this.handle.db
      .prepare(
        'UPDATE team_memberships SET left_at = ? WHERE team_id = ? AND user_id = ? AND left_at IS NULL',
      )
      .run(new Date().toISOString(), teamId, userId);
  }

  members(teamId: string): TeamMember[] {
    return (
      this.handle.db
        .prepare(
          `SELECT u.id AS userId, u.display_name AS displayName
             FROM team_memberships tm
             JOIN users u ON u.id = tm.user_id
            WHERE tm.team_id = ? AND tm.left_at IS NULL AND u.active = 1
            ORDER BY u.display_name`,
        )
        .all(teamId) as TeamMember[]
    );
  }

  /** Jogadores habilitados de uma equipe — base da elegibilidade (FR-008). */
  eligiblePlayers(teamId: string): TeamMember[] {
    return this.handle.db
      .prepare(
        `SELECT u.id AS userId, u.display_name AS displayName
           FROM team_memberships tm
           JOIN users u ON u.id = tm.user_id
          WHERE tm.team_id = ? AND tm.left_at IS NULL AND u.active = 1
            AND u.role IN ('PLAYER','FACILITATOR','ADMIN')
          ORDER BY u.display_name`,
      )
      .all(teamId) as TeamMember[];
  }

  /** Desativacao logica: exclusao fisica que romperia historico e proibida. */
  deactivate(teamId: string): void {
    this.handle.db
      .prepare('UPDATE teams SET active = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), teamId);
  }

  /** True se a equipe possui resultados historicos (bloqueia exclusao fisica). */
  hasHistory(teamId: string): boolean {
    const row = this.handle.db
      .prepare('SELECT 1 AS ok FROM match_teams WHERE team_id = ? LIMIT 1')
      .get(teamId) as { ok: number } | undefined;
    return row !== undefined;
  }
}
