/**
 * Projecao de pontuacao (T054) — FR-052, FR-053, SC-010.
 *
 * `score_events` e a fonte contabil imutavel; `match_teams.score` e apenas uma
 * projecao recomputavel. Toda pontuacao tem uma chave de deduplicacao que
 * impede dupla contagem do mesmo motivo para o mesmo ativo/equipe/rodada.
 *
 * A pontuacao pertence a EQUIPE; `actor_id` fica registrado apenas para
 * auditoria de quem realizou a acao.
 */
import type { ScoreKind } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';

export interface ScoreBreakdownRow {
  kind: ScoreKind;
  count: number;
  points: number;
}

export class ScoringProjection {
  constructor(private readonly handle: DatabaseHandle) {}

  /** Soma auditavel dos eventos de pontuacao da rodada. Nunca negativa. */
  computeScore(runId: string): number {
    const row = this.handle.db
      .prepare('SELECT COALESCE(SUM(points), 0) AS total FROM score_events WHERE run_id = ?')
      .get(runId) as { total: number };
    return Math.max(0, row.total);
  }

  /** Recomputa e grava a projecao em `match_teams.score`. */
  reproject(runId: string): number {
    const total = this.computeScore(runId);
    this.handle.db.prepare('UPDATE match_teams SET score = ? WHERE id = ?').run(total, runId);
    return total;
  }

  /** Recomputa todas as runs de uma sessao (util pos-reinicio, SC-010). */
  reprojectMatch(matchId: string): void {
    for (const row of this.handle.db
      .prepare('SELECT id FROM match_teams WHERE match_id = ?')
      .all(matchId) as { id: string }[]) {
      this.reproject(row.id);
    }
  }

  /** Composicao da pontuacao por motivo — base do debriefing e da auditoria. */
  breakdown(runId: string): ScoreBreakdownRow[] {
    return this.handle.db
      .prepare(
        `SELECT kind, COUNT(*) AS count, COALESCE(SUM(points), 0) AS points
           FROM score_events WHERE run_id = ? GROUP BY kind ORDER BY kind`,
      )
      .all(runId) as ScoreBreakdownRow[];
  }

  /** True se aquela chave de deduplicacao ja foi aplicada. */
  hasDedupKey(dedupKey: string): boolean {
    const row = this.handle.db
      .prepare('SELECT 1 AS ok FROM score_events WHERE dedup_key = ?')
      .get(dedupKey) as { ok: number } | undefined;
    return row !== undefined;
  }
}
