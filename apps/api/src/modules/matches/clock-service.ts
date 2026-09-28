/**
 * Relogio autoritativo de jogo (parte de T028) — FR-063, FR-068.
 *
 * `active_elapsed_ms` acumula apenas o tempo em que a sessao esteve RUNNING.
 * `clock_anchor_utc` e a ancora do trecho corrente; ao pausar, o trecho e
 * incorporado a `active_elapsed_ms` e a ancora e limpa. Assim uma pausa (ou uma
 * indisponibilidade do servico) nao consome o prazo de 15s de nenhum alerta.
 *
 * O tempo real entra por parametro (`nowUtc`) para manter tudo testavel.
 */
import type { MatchStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';

export interface MatchClockRow {
  id: string;
  status: MatchStatus;
  active_elapsed_ms: number;
  clock_anchor_utc: string | null;
  persisted_clock_utc: string | null;
}

export class ClockService {
  constructor(private readonly handle: DatabaseHandle) {}

  private row(matchId: string): MatchClockRow {
    const row = this.handle.db
      .prepare(
        `SELECT id, status, active_elapsed_ms, clock_anchor_utc, persisted_clock_utc
           FROM matches WHERE id = ?`,
      )
      .get(matchId) as MatchClockRow | undefined;
    if (!row) throw new Error(`Match ${matchId} nao encontrada.`);
    return row;
  }

  /** Tempo de jogo ativo atual, em ms. Nao avanca quando pausada/finalizada. */
  gameTimeMs(matchId: string, nowUtc = new Date()): number {
    const row = this.row(matchId);
    return this.computeGameTime(row, nowUtc);
  }

  computeGameTime(row: MatchClockRow, nowUtc: Date): number {
    if (row.status !== 'RUNNING' || !row.clock_anchor_utc) return row.active_elapsed_ms;
    const anchored = new Date(row.clock_anchor_utc).getTime();
    const delta = Math.max(0, nowUtc.getTime() - anchored);
    return row.active_elapsed_ms + delta;
  }

  /** Inicia o relogio (transicao para RUNNING). */
  start(matchId: string, nowUtc = new Date()): void {
    this.handle.db
      .prepare(
        `UPDATE matches SET status = 'RUNNING', clock_anchor_utc = ?, persisted_clock_utc = ?,
                updated_at = ? WHERE id = ?`,
      )
      .run(nowUtc.toISOString(), nowUtc.toISOString(), nowUtc.toISOString(), matchId);
  }

  /** Pausa: incorpora o trecho corrente e congela os prazos pendentes. */
  pause(matchId: string, nowUtc = new Date()): number {
    const row = this.row(matchId);
    const elapsed = this.computeGameTime(row, nowUtc);
    this.handle.db
      .prepare(
        `UPDATE matches SET status = 'PAUSED', active_elapsed_ms = ?, clock_anchor_utc = NULL,
                persisted_clock_utc = ?, updated_at = ? WHERE id = ?`,
      )
      .run(elapsed, nowUtc.toISOString(), nowUtc.toISOString(), matchId);
    return elapsed;
  }

  /** Retoma: nova ancora, preservando o tempo restante de todos os prazos. */
  resume(matchId: string, nowUtc = new Date()): void {
    this.handle.db
      .prepare(
        `UPDATE matches SET status = 'RUNNING', clock_anchor_utc = ?, persisted_clock_utc = ?,
                updated_at = ? WHERE id = ?`,
      )
      .run(nowUtc.toISOString(), nowUtc.toISOString(), nowUtc.toISOString(), matchId);
  }

  /** Checkpoint periodico do relogio (a cada ~1s e em toda mutacao). */
  checkpoint(matchId: string, nowUtc = new Date()): void {
    const row = this.row(matchId);
    if (row.status !== 'RUNNING') return;
    const elapsed = this.computeGameTime(row, nowUtc);
    this.handle.db
      .prepare(
        `UPDATE matches SET active_elapsed_ms = ?, clock_anchor_utc = ?, persisted_clock_utc = ?
           WHERE id = ?`,
      )
      .run(elapsed, nowUtc.toISOString(), nowUtc.toISOString(), matchId);
  }

  status(matchId: string): MatchStatus {
    return this.row(matchId).status;
  }

  setStatus(matchId: string, status: MatchStatus, nowUtc = new Date()): void {
    this.handle.db
      .prepare('UPDATE matches SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, nowUtc.toISOString(), matchId);
  }
}
