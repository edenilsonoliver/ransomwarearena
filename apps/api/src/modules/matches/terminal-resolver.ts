/**
 * Resolucao de condicoes terminais no nivel de persistencia (T053).
 *
 * A AVALIACAO em si e do motor puro (`engine/terminal-conditions.ts`) e ja e
 * aplicada dentro de `applyCommand`/`advanceTime`. Este modulo cuida dos efeitos
 * de banco que acompanham um encerramento:
 * - suprimir eventos futuros pendentes da rodada (FR-033);
 * - congelar a pontuacao (projecao final);
 * - encerrar a SESSAO quando todas as equipes atingem resultado terminal (FR-015).
 */
import type { RunStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { ClockService } from './clock-service.js';
import { ScoringProjection } from './scoring-projection.js';

export class TerminalResolver {
  private readonly scoring: ScoringProjection;

  constructor(private readonly handle: DatabaseHandle) {
    this.scoring = new ScoringProjection(handle);
  }

  /** Suprime toda a fila futura de uma rodada encerrada. */
  suppressPendingEvents(runId: string): void {
    this.handle.db
      .prepare(
        "UPDATE scheduled_events SET status = 'SUPPRESSED' WHERE run_id = ? AND status = 'PENDING'",
      )
      .run(runId);
  }

  /** Congela a rodada: projecao final de pontos e fila futura cancelada. */
  finalizeRun(runId: string, status: RunStatus, endedAtGameMs: number): void {
    this.suppressPendingEvents(runId);
    const score = this.scoring.reproject(runId);
    this.handle.db
      .prepare(
        `UPDATE match_teams SET status = ?, score = ?, ended_at_game_ms = ?, end_reason = ?
          WHERE id = ?`,
      )
      .run(status, score, endedAtGameMs, status, runId);
  }

  /** True se todas as equipes da sessao atingiram um resultado terminal. */
  allRunsFinished(matchId: string): boolean {
    const row = this.handle.db
      .prepare(
        "SELECT COUNT(*) AS pending FROM match_teams WHERE match_id = ? AND status = 'ACTIVE'",
      )
      .get(matchId) as { pending: number };
    return row.pending === 0;
  }

  /**
   * Encerra a sessao quando todas as equipes terminaram (FR-015). Resultados
   * definitivos so sao publicados a partir desse ponto.
   */
  finishMatchIfAllRunsEnded(matchId: string, nowUtc = new Date()): boolean {
    if (!this.allRunsFinished(matchId)) return false;
    // Fecha o trecho corrente do relogio ANTES de mudar o status: depois de
    // FINISHED o tempo de jogo fica congelado no ultimo valor persistido.
    new ClockService(this.handle).checkpoint(matchId, nowUtc);
    this.handle.db
      .prepare(
        "UPDATE matches SET status = 'FINISHED', clock_anchor_utc = NULL, updated_at = ? WHERE id = ? AND status IN ('RUNNING','PAUSED')",
      )
      .run(nowUtc.toISOString(), matchId);
    return true;
  }
}
