/**
 * Scheduler de processo unico (T028) — research.md secao 9.
 *
 * - Varre `scheduled_events` pendentes a cada ~200ms.
 * - Deadlines tambem sao avancados ao processar cada comando (ver
 *   command-dispatcher), para que uma acao nao ganhe tempo por chegar entre dois
 *   ciclos de polling.
 * - Checkpoint do relogio a cada segundo e em toda transacao de mutacao.
 *
 * Este modulo e a UNICA parte de `engine/` que lida com o relogio real, porque e
 * o adaptador de tempo — a logica de transicao continua pura e recebe o tempo
 * como parametro. Exige o lock de instancia unica (`db/instance-lock.ts`).
 */
import type { DatabaseHandle } from '../db/connection.js';
import type { ClockService } from '../modules/matches/clock-service.js';

export const SCHEDULER_TICK_MS = 200;
const CHECKPOINT_INTERVAL_MS = 1000;

export interface SchedulerDeps {
  handle: DatabaseHandle;
  clock: ClockService;
  /** Avanca uma run especifica, persistindo e publicando o que ocorreu. */
  advanceRun: (runId: string, matchId: string) => void;
}

export class GameScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastCheckpointMs = 0;
  private running = false;

  constructor(private readonly deps: SchedulerDeps) {}

  /** Runs ativas de sessoes em RUNNING que possuem algum deadline pendente. */
  private dueRuns(): { runId: string; matchId: string }[] {
    return this.deps.handle.db
      .prepare(
        `SELECT DISTINCT mt.id AS runId, mt.match_id AS matchId
           FROM match_teams mt
           JOIN matches m ON m.id = mt.match_id
          WHERE mt.status = 'ACTIVE' AND m.status = 'RUNNING'`,
      )
      .all() as { runId: string; matchId: string }[];
  }

  /** Um ciclo de varredura. Exposto para testes com relogio controlado. */
  tick(nowMs = Date.now()): void {
    if (this.running) return; // nunca reentrante
    this.running = true;
    try {
      for (const { runId, matchId } of this.dueRuns()) {
        try {
          this.deps.advanceRun(runId, matchId);
        } catch {
          // Uma run com problema nao interrompe as demais equipes.
        }
      }

      if (nowMs - this.lastCheckpointMs >= CHECKPOINT_INTERVAL_MS) {
        this.lastCheckpointMs = nowMs;
        for (const row of this.deps.handle.db
          .prepare("SELECT id FROM matches WHERE status = 'RUNNING'")
          .all() as { id: string }[]) {
          try {
            this.deps.clock.checkpoint(row.id);
          } catch {
            /* checkpoint best-effort */
          }
        }
      }
    } finally {
      this.running = false;
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), SCHEDULER_TICK_MS);
    // Nao manter o processo vivo apenas pelo timer.
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
