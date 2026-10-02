/**
 * Recuperacao pos-falha (T055) — FR-068, SC-011.
 *
 * Apos uma interrupcao nao planejada, cada sessao em andamento volta PAUSADA,
 * no ultimo tempo de jogo persistido de forma consistente. Como
 * `active_elapsed_ms` so acumula o tempo em que a sessao esteve RUNNING, o
 * periodo de indisponibilidade simplesmente nao e contado — logo nao e
 * descontado da janela de 10s de nenhum alerta pendente.
 *
 * O facilitador precisa retomar explicitamente a sessao.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { ClockService } from './clock-service.js';
import { recordLifecycleEvent } from './match-announcements.js';
import { ScoringProjection } from './scoring-projection.js';

export interface RecoveredMatch {
  matchId: string;
  restoredGameTimeMs: number;
}

export class RecoveryService {
  private readonly clock: ClockService;
  private readonly scoring: ScoringProjection;

  constructor(private readonly handle: DatabaseHandle) {
    this.clock = new ClockService(handle);
    this.scoring = new ScoringProjection(handle);
  }

  /**
   * Chamado na inicializacao do processo. Toda sessao que estava RUNNING volta
   * como PAUSED no checkpoint persistido.
   */
  recoverInterruptedMatches(): RecoveredMatch[] {
    const running = this.handle.db
      .prepare("SELECT id, active_elapsed_ms FROM matches WHERE status = 'RUNNING'")
      .all() as { id: string; active_elapsed_ms: number }[];

    const recovered: RecoveredMatch[] = [];
    for (const match of running) {
      this.handle.transaction(() => {
        // Descarta a ancora: o tempo entre a falha e o restart nao conta.
        this.handle.db
          .prepare(
            `UPDATE matches SET status = 'PAUSED', clock_anchor_utc = NULL,
                    active_elapsed_ms = ?, updated_at = ?
               WHERE id = ?`,
          )
          .run(match.active_elapsed_ms, new Date().toISOString(), match.id);

        // Reprojeta o placar a partir de score_events (fonte contabil).
        this.scoring.reprojectMatch(match.id);

        // Quem reconectar recebe a pausa por replay (ninguem esta conectado agora).
        recordLifecycleEvent(this.handle, match.id, 'MATCH_PAUSED', match.active_elapsed_ms);

        this.handle.db
          .prepare(
            `INSERT INTO audit_events (id, actor_id, action, target_type, target_id, result, detail_json, timestamp_utc)
             VALUES (?, NULL, 'MATCH_RECOVERED_PAUSED', 'match', ?, 'SUCCESS', '{}', ?)`,
          )
          .run(randomUUID(), match.id, new Date().toISOString());
      });

      recovered.push({
        matchId: match.id,
        restoredGameTimeMs: match.active_elapsed_ms,
      });
    }
    return recovered;
  }

  /** Tempo de jogo restaurado de uma sessao (para conferencia/monitor). */
  restoredGameTime(matchId: string): number {
    return this.clock.gameTimeMs(matchId);
  }
}
