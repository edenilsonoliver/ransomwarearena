/**
 * Ciclo de vida da sessao (T046) — FR-008, FR-009, FR-013.
 *
 * DRAFT -> LOBBY -> RUNNING <-> PAUSED -> FINISHED
 * CANCELLED e terminal administrativo, distinto de derrota e fora do ranking.
 *
 * O inicio exige >= 2 equipes distintas, cada uma com ao menos um jogador
 * habilitado. Pausa/retomada afetam TODAS as equipes igualmente e sao auditadas.
 */
import { randomUUID } from 'node:crypto';
import type { MatchStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { DEFAULT_CADENCE, type RoundCadence } from '../../engine/state.js';
import { AuditLog, type AuditAction } from '../audit/audit-log.js';
import { HttpError, notFound } from '../identity/auth-middleware.js';
import { TeamsService } from '../teams/teams-service.js';
import { ClockService } from './clock-service.js';

export interface MatchRecord {
  matchId: string;
  title: string;
  status: MatchStatus;
  rulesVersion: string;
  scenarioVersion: string;
  teamIds: string[];
}

/** Transicoes validas do ciclo de vida. */
const ALLOWED_TRANSITIONS: Record<MatchStatus, MatchStatus[]> = {
  DRAFT: ['LOBBY', 'CANCELLED'],
  LOBBY: ['RUNNING', 'CANCELLED'],
  RUNNING: ['PAUSED', 'FINISHED', 'CANCELLED'],
  PAUSED: ['RUNNING', 'FINISHED', 'CANCELLED'],
  FINISHED: [],
  CANCELLED: [],
};

export function canTransition(from: MatchStatus, to: MatchStatus): boolean {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

export class MatchLifecycle {
  private readonly teams: TeamsService;
  private readonly clock: ClockService;
  private readonly auditLog: AuditLog;

  constructor(private readonly handle: DatabaseHandle) {
    this.teams = new TeamsService(handle);
    this.clock = new ClockService(handle);
    this.auditLog = new AuditLog(handle);
  }

  /** Cria a sessao em DRAFT, vinculando equipes (a run so nasce no start). */
  create(input: {
    title: string;
    teamIds: string[];
    createdBy: string;
    config?: Partial<RoundCadence>;
  }): MatchRecord {
    const title = input.title.trim();
    if (title.length === 0) throw new HttpError(400, 'INVALID_TITLE', 'Titulo vazio.');

    const uniqueTeams = [...new Set(input.teamIds)];
    for (const teamId of uniqueTeams) {
      if (!this.teams.get(teamId)) {
        throw new HttpError(400, 'TEAM_NOT_FOUND', 'Equipe informada nao existe.');
      }
    }

    const matchId = randomUUID();
    const now = new Date().toISOString();
    const cadence: RoundCadence = { ...DEFAULT_CADENCE, ...input.config };

    this.handle.transaction(() => {
      this.handle.db
        .prepare(
          `INSERT INTO matches
             (id, title, status, rules_version, scenario_version, config_json,
              active_elapsed_ms, created_by, created_at, updated_at)
           VALUES (?, ?, 'DRAFT', 'v1', 'v1', ?, 0, ?, ?, ?)`,
        )
        .run(matchId, title, JSON.stringify(cadence), input.createdBy, now, now);

      this.handle.db
        .prepare('INSERT INTO match_facilitators (match_id, user_id) VALUES (?, ?)')
        .run(matchId, input.createdBy);

      // As equipes vinculadas ficam registradas como runs placeholder em DRAFT;
      // o cenario privado e os ativos so sao gerados no start atomico (FR-010).
      for (const teamId of uniqueTeams) {
        const team = this.teams.get(teamId)!;
        this.handle.db
          .prepare(
            `INSERT INTO match_teams
               (id, match_id, team_id, team_name_snapshot, status, score, revision, last_sequence, created_at)
             VALUES (?, ?, ?, ?, 'ACTIVE', 0, 0, 0, ?)`,
          )
          .run(randomUUID(), matchId, teamId, team.name, now);
      }
    });

    return {
      matchId,
      title,
      status: 'DRAFT',
      rulesVersion: 'v1',
      scenarioVersion: 'v1',
      teamIds: uniqueTeams,
    };
  }

  get(matchId: string): MatchRecord {
    const row = this.handle.db
      .prepare(
        'SELECT id, title, status, rules_version, scenario_version FROM matches WHERE id = ?',
      )
      .get(matchId) as
      | {
          id: string;
          title: string;
          status: MatchStatus;
          rules_version: string;
          scenario_version: string;
        }
      | undefined;
    if (!row) throw notFound();

    const teamIds = (
      this.handle.db
        .prepare('SELECT team_id FROM match_teams WHERE match_id = ?')
        .all(matchId) as { team_id: string }[]
    ).map((r) => r.team_id);

    return {
      matchId: row.id,
      title: row.title,
      status: row.status,
      rulesVersion: row.rules_version,
      scenarioVersion: row.scenario_version,
      teamIds,
    };
  }

  /** Move DRAFT -> LOBBY, abrindo a confirmacao de prontidao. */
  openLobby(matchId: string): void {
    this.assertTransition(matchId, 'LOBBY');
    this.clock.setStatus(matchId, 'LOBBY');
  }

  private assertTransition(matchId: string, to: MatchStatus): MatchStatus {
    const current = this.get(matchId).status;
    if (!canTransition(current, to)) {
      throw new HttpError(
        409,
        'INVALID_TRANSITION',
        `Transicao de ${current} para ${to} nao permitida.`,
      );
    }
    return current;
  }

  /**
   * Elegibilidade de inicio (FR-008): ao menos 2 equipes distintas, cada uma com
   * pelo menos um jogador habilitado.
   */
  startEligibility(matchId: string): { eligible: boolean; reason?: string; teamIds: string[] } {
    const teamIds = this.get(matchId).teamIds;
    if (teamIds.length < 2) {
      return {
        eligible: false,
        reason: 'Sao necessarias pelo menos duas equipes distintas vinculadas.',
        teamIds,
      };
    }
    for (const teamId of teamIds) {
      if (this.teams.eligiblePlayers(teamId).length === 0) {
        return {
          eligible: false,
          reason: 'Cada equipe precisa de ao menos um jogador habilitado.',
          teamIds,
        };
      }
    }
    return { eligible: true, teamIds };
  }

  /** Registra a prontidao de um participante no lobby (FR-010). */
  markReady(matchId: string, userId: string, rulesAckVersion = 'v1'): void {
    const now = new Date().toISOString();
    const updated = this.handle.db
      .prepare(
        `UPDATE match_participants SET ready_at = ?, rules_ack_version = ?
          WHERE match_id = ? AND user_id = ?`,
      )
      .run(now, rulesAckVersion, matchId, userId);

    // Antes do start atomico ainda nao existe `match_participants`; nesse caso a
    // prontidao e registrada na trilha de auditoria e reconciliada no start.
    if (Number(updated.changes) === 0) {
      this.auditLog.record({
        actorId: userId,
        action: 'LOBBY_READY',
        targetType: 'match',
        targetId: matchId,
        detail: { rulesAckVersion },
      });
    }
  }

  /** True se o usuario confirmou prontidao nesta sessao. */
  isReady(matchId: string, userId: string): boolean {
    const fromParticipants = this.handle.db
      .prepare(
        'SELECT ready_at FROM match_participants WHERE match_id = ? AND user_id = ? AND ready_at IS NOT NULL',
      )
      .get(matchId, userId) as { ready_at: string } | undefined;
    if (fromParticipants) return true;

    const fromAudit = this.handle.db
      .prepare(
        `SELECT 1 AS ok FROM audit_events
          WHERE action = 'LOBBY_READY' AND target_id = ? AND actor_id = ? LIMIT 1`,
      )
      .get(matchId, userId) as { ok: number } | undefined;
    return fromAudit !== undefined;
  }

  /** Pausa global: congela o relogio e todos os prazos, com auditoria (FR-013). */
  pause(matchId: string, actorId: string): number {
    this.assertTransition(matchId, 'PAUSED');
    let elapsed = 0;
    this.handle.transaction(() => {
      elapsed = this.clock.pause(matchId);
      this.audit(actorId, 'MATCH_PAUSED', matchId, { elapsed });
    });
    return elapsed;
  }

  /** Retomada global: preserva o tempo restante de todos os prazos pendentes. */
  resume(matchId: string, actorId: string): void {
    this.assertTransition(matchId, 'RUNNING');
    this.handle.transaction(() => {
      this.clock.resume(matchId);
      this.audit(actorId, 'MATCH_RESUMED', matchId, {});
    });
  }

  /** Cancelamento administrativo — fora do ranking competitivo (FR-009). */
  cancel(matchId: string, actorId: string, reason: string): void {
    this.assertTransition(matchId, 'CANCELLED');
    this.handle.transaction(() => {
      const now = new Date().toISOString();
      this.handle.db
        .prepare(
          "UPDATE matches SET status = 'CANCELLED', clock_anchor_utc = NULL, updated_at = ? WHERE id = ?",
        )
        .run(now, matchId);
      this.handle.db
        .prepare(
          "UPDATE match_teams SET status = 'CANCELLED', end_reason = 'CANCELLED' WHERE match_id = ? AND status = 'ACTIVE'",
        )
        .run(matchId);
      this.handle.db
        .prepare(
          "UPDATE scheduled_events SET status = 'SUPPRESSED' WHERE status = 'PENDING' AND run_id IN (SELECT id FROM match_teams WHERE match_id = ?)",
        )
        .run(matchId);
      this.audit(actorId, 'MATCH_CANCELLED', matchId, { reason });
    });
  }

  /**
   * Trilha administrativa da sessao. Desde T105 delega ao modulo `audit`, que e
   * o unico ponto de escrita em `audit_events` e redige segredos no detalhe; a
   * assinatura foi mantida para nao mexer nos chamadores ja testados.
   */
  audit(actorId: string | null, action: string, targetId: string, detail: unknown): void {
    this.auditLog.record({
      actorId,
      action: action as AuditAction,
      targetType: 'match',
      targetId,
      detail: (detail ?? {}) as Record<string, unknown>,
    });
  }

  /** Runs de uma sessao (usado pelo leaderboard e pelo monitor). */
  runsOf(matchId: string): { runId: string; teamId: string; teamName: string; status: string; score: number }[] {
    return (
      this.handle.db
        .prepare(
          `SELECT id AS runId, team_id AS teamId, team_name_snapshot AS teamName,
                  status, score
             FROM match_teams WHERE match_id = ? ORDER BY team_name_snapshot`,
        )
        .all(matchId) as {
        runId: string;
        teamId: string;
        teamName: string;
        status: string;
        score: number;
      }[]
    );
  }
}
