/**
 * Laco da simulacao: simulacao orientada a eventos sobre o relogio falso.
 *
 * A cada passo o relogio salta para o proximo instante relevante — proxima acao
 * de um bot, proximo prazo agendado no banco (e 1 ms antes dele, para pegar a
 * fronteira do `>=`), um gancho do cenario ou a amostragem periodica — o
 * scheduler REAL roda `tick()`, os bots agem pela API e os invariantes sao
 * conferidos.
 */
import { flushIo } from './client.js';
import type { Bot } from './bots.js';
import type { Findings } from './findings.js';
import { InvariantChecker } from './invariants.js';
import type { World } from './world.js';

export interface Hook {
  name: string;
  /** Instante de parede (relogio falso) em que dispara; ou use `when`. */
  atWall?: number;
  /** Dispara na primeira vez em que a condicao for verdadeira. */
  when?: (sim: Sim) => boolean;
  run: (sim: Sim) => Promise<void>;
  done?: boolean;
}

export interface SimOptions {
  name: string;
  world: World;
  findings: Findings;
  bots: Bot[];
  hooks?: Hook[];
  /** Interrompe quando o tempo de jogo passar disso (rede de seguranca). */
  maxGameMs: number;
  sampleMs?: number;
  /** Chamado apos ambas as rodadas terminarem (sondas de pos-jogo). */
  onAllTerminal?: (sim: Sim) => Promise<void>;
}

export class Sim {
  readonly world: World;
  readonly findings: Findings;
  readonly bots: Bot[];
  readonly hooks: Hook[];
  readonly checker: InvariantChecker;
  steps = 0;
  /** Maximo de alertas simultaneos observado por equipe. */
  maxConcurrentAlerts: Record<'A' | 'B', number> = { A: 0, B: 0 };
  terminalAtGameMs: Record<string, number> = {};

  constructor(private readonly opts: SimOptions) {
    this.world = opts.world;
    this.findings = opts.findings;
    this.bots = opts.bots;
    this.hooks = opts.hooks ?? [];
    this.checker = new InvariantChecker(opts.world, opts.findings, opts.name);
  }

  get scenario(): string {
    return this.opts.name;
  }

  /** Entrega aos bots os eventos recebidos por WS desde o ultimo passo. */
  async deliver(): Promise<void> {
    await flushIo();
    for (const bot of this.bots) bot.pump();
  }

  runsTerminal(): boolean {
    const row = this.world.handle.db
      .prepare("SELECT COUNT(*) AS c FROM match_teams WHERE match_id = ? AND status = 'ACTIVE'")
      .get(this.world.matchId) as { c: number };
    return row.c === 0;
  }

  /** Proximo prazo agendado (parede) de uma run ativa, e 1 ms antes dele. */
  private scheduledWalls(now: number): number[] {
    if (this.world.matchStatus() !== 'RUNNING') return [];
    const gt = this.world.gameTime();
    const rows = this.world.handle.db
      .prepare(
        `SELECT DISTINCT s.due_game_ms AS due
           FROM scheduled_events s JOIN match_teams m ON m.id = s.run_id
          WHERE m.match_id = ? AND m.status = 'ACTIVE' AND s.status = 'PENDING' AND s.due_game_ms > ?
          ORDER BY s.due_game_ms LIMIT 4`,
      )
      .all(this.world.matchId, gt) as { due: number }[];
    const walls: number[] = [];
    for (const { due } of rows) {
      walls.push(now + (due - gt) - 1, now + (due - gt));
    }
    return walls.filter((w) => w > now);
  }

  private trackAlertConcurrency(): void {
    for (const team of [this.world.teams.A, this.world.teams.B]) {
      const row = this.world.handle.db
        .prepare("SELECT COUNT(*) AS c FROM assets WHERE run_id = ? AND condition = 'ALERT'")
        .get(team.runId) as { c: number };
      this.findings.statMax(`alertas simultaneos (${this.scenario})`, `equipe ${team.key}`, row.c);
      this.maxConcurrentAlerts[team.key] = Math.max(this.maxConcurrentAlerts[team.key], row.c);
    }
  }

  private noteTerminals(): void {
    const rows = this.world.handle.db
      .prepare("SELECT id, status, ended_at_game_ms FROM match_teams WHERE match_id = ? AND status != 'ACTIVE'")
      .all(this.world.matchId) as { id: string; status: string; ended_at_game_ms: number }[];
    for (const r of rows) {
      const key = r.id === this.world.teams.A.runId ? 'A' : 'B';
      if (!(key in this.terminalAtGameMs)) this.terminalAtGameMs[key] = r.ended_at_game_ms;
    }
  }

  async run(): Promise<void> {
    const { world, bots } = this;
    for (const bot of bots) await bot.start();
    await this.deliver();

    let nextSample = world.now() + (this.opts.sampleMs ?? 1000);
    let stuck = 0;
    let postGameDone = false;

    for (this.steps = 0; this.steps < 400_000; this.steps += 1) {
      const now = world.now();
      const gt = world.gameTime();
      const terminal = this.runsTerminal();

      if (terminal && !postGameDone) {
        postGameDone = true;
        this.noteTerminals();
        await this.opts.onAllTerminal?.(this);
        await this.deliver();
        this.checker.check({ afterTick: true });
      }
      const pendingHooks = this.hooks.filter((h) => !h.done);
      const pendingWork =
        bots.some((b) => !b.finished && b.nextAt() !== null) || pendingHooks.some((h) => h.atWall !== undefined);
      if (terminal && postGameDone && !pendingHooks.length) break;
      if (terminal && postGameDone && !pendingWork) break;
      if (gt > this.opts.maxGameMs && world.matchStatus() === 'RUNNING') break;

      const candidates: number[] = [nextSample, ...this.scheduledWalls(now)];
      for (const bot of bots) {
        const at = bot.nextAt();
        if (at !== null) candidates.push(at);
      }
      for (const hook of pendingHooks) if (hook.atWall !== undefined) candidates.push(hook.atWall);

      let target = Math.max(world.now(), Math.min(...candidates));
      // Condicoes (`when`) so avaliam em passos de amostragem ou de bot.
      if (target === world.now()) {
        stuck += 1;
        if (stuck > 25) target = world.now() + 1;
      } else {
        stuck = 0;
      }
      world.setWall(target);

      world.tick();
      await this.deliver();

      for (const hook of this.hooks) {
        if (hook.done) continue;
        const due =
          (hook.atWall !== undefined && hook.atWall <= target) || (hook.when ? hook.when(this) : false);
        if (!due) continue;
        hook.done = true;
        await hook.run(this);
        await this.deliver();
      }

      for (const bot of bots) {
        await bot.runDue(target);
      }
      await this.deliver();

      this.trackAlertConcurrency();
      this.checker.check({ afterTick: true });
      if (target >= nextSample) nextSample = target + (this.opts.sampleMs ?? 1000);
    }

    await this.deliver();
    this.checker.check({ afterTick: true });
    for (const bot of bots) {
      if (bot.client.wsOpen) this.checker.checkWsParity(bot.client, bot.runId, bot.wsAfter);
    }
  }
}
