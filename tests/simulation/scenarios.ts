/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Montagem dos cenarios: quem sao os 8 jogadores e o que acontece na partida.
 */
import {
  AnalystBot,
  ContainerBot,
  ProtectorBot,
  TeamBrain,
  makeRng,
  type Bot,
  type BotEnv,
} from './bots.js';
import { ChaosBot } from './chaos.js';
import type { Findings } from './findings.js';
import {
  earlyVisibilityProbes,
  endedRunWriteProbe,
  pauseMidAlertHook,
  postGameProbes,
  resultsGateWatch,
  serverRestartHook,
  websocketChurnHook,
} from './hooks.js';
import { Sim, type Hook } from './sim.js';
import { World, type WorldOptions } from './world.js';

/** Ganchos do jogo completo: probes iniciais, vigilia do portao, pausa, queda de WS e reinicio. */
export function fullGameHooks(
  world: World,
  opts: { restartAtGameMs?: number; churnAtGameMs?: number } = {},
): Hook[] {
  const early = earlyVisibilityProbes();
  early.atWall = world.startedAtWall + 2_000;
  const gate = resultsGateWatch(90_000);
  gate.atWall = world.startedAtWall + 60_000;
  return [
    early,
    gate,
    pauseMidAlertHook(20_000),
    endedRunWriteProbe(),
    websocketChurnHook(opts.churnAtGameMs ?? 300_000, 80_000),
    serverRestartHook(opts.restartAtGameMs ?? 540_000, 30_000),
  ];
}

export interface ScenarioSummary {
  name: string;
  seeds: { A: string; B: string };
  steps: number;
  gameEndMs: number;
  teams: Record<
    'A' | 'B',
    {
      status: string;
      score: number;
      endedAtGameMs: number | null;
      lostAssets: number;
      isolatedNow: number;
      domainEvents: number;
    }
  >;
  maxConcurrentAlerts: Record<'A' | 'B', number>;
  matchStatusAtEnd: string;
}

export interface ScenarioSetup {
  name: string;
  world: WorldOptions;
  /** Quantas respostas erradas o analista do time B envia (2 deixa 1 tentativa livre). */
  bWrongAnswers?: number;
  maxGameMs?: number;
  /** Ganchos extras (pausa, reinicio, reconexao...). */
  hooks?: (world: World) => Hook[];
  /** Cria o bot do 4o jogador do time B (caos); se ausente, um bot de contencao. */
  makeBotB4?: (env: BotEnv, world: World) => Bot;
  onAllTerminal?: (sim: Sim, world: World) => Promise<void>;
  /** Roda antes de iniciar a partida (ex.: sondas de lobby). */
  beforeStart?: (world: World) => Promise<void>;
  skipReady?: string[];
}

export function buildBots(
  world: World,
  findings: Findings,
  setup: ScenarioSetup,
): { bots: Bot[]; envs: { A: BotEnv; B: BotEnv } } {
  const mkEnv = (key: 'A' | 'B', label: string): BotEnv => ({
    world,
    findings,
    scenario: setup.name,
    brain: brains[key],
    rng: makeRng(world.seeds[key], label),
  });
  const brains = { A: new TeamBrain(), B: new TeamBrain() };
  const [a1, a2, a3, a4] = world.teams.A.players as [any, any, any, any];
  const [b1, b2, b3, b4] = world.teams.B.players as [any, any, any, any];

  const analystA = new AnalystBot(mkEnv('A', 'A3'), a3, world.teams.A, 'smart');
  analystA.plan();
  const protectorA = new ProtectorBot(mkEnv('A', 'A4'), a4, world.teams.A);
  protectorA.plan();
  const analystB = new AnalystBot(
    mkEnv('B', 'B3'),
    b3,
    world.teams.B,
    'unlucky',
    setup.bWrongAnswers ?? 3,
  );
  analystB.plan();

  const b4env = mkEnv('B', 'B4');
  let botB4: Bot;
  if (setup.makeBotB4) {
    botB4 = setup.makeBotB4(b4env, world);
  } else {
    const chaos = new ChaosBot(b4env, b4, world.teams.B, b1);
    chaos.plan();
    botB4 = chaos;
  }

  const bots: Bot[] = [
    new ContainerBot(mkEnv('A', 'A1'), a1, world.teams.A, 'FIREWALL', [2_000, 6_000], 0.05),
    new ContainerBot(mkEnv('A', 'A2'), a2, world.teams.A, 'NIC', [4_000, 10_000]),
    analystA,
    protectorA,
    new ContainerBot(mkEnv('B', 'B1'), b1, world.teams.B, 'FIREWALL', [3_000, 16_000], 0.1),
    new ContainerBot(mkEnv('B', 'B2'), b2, world.teams.B, 'NIC', [5_000, 18_000]),
    analystB,
    botB4,
  ];
  return { bots, envs: { A: mkEnv('A', 'x'), B: mkEnv('B', 'x') } };
}

export async function runScenario(
  findings: Findings,
  setup: ScenarioSetup,
): Promise<{ summary: ScenarioSummary; world: World; sim: Sim }> {
  const world = await World.create(setup.world);
  try {
    await world.enterLobby(setup.skipReady ?? []);
    await setup.beforeStart?.(world);
    await world.start();

    const { bots } = buildBots(world, findings, setup);
    const sim = new Sim({
      name: setup.name,
      world,
      findings,
      bots,
      hooks: setup.hooks?.(world) ?? [],
      maxGameMs: setup.maxGameMs ?? 1_300_000,
      onAllTerminal: async (s) => {
        await postGameProbes(s);
        await setup.onAllTerminal?.(s, world);
      },
    });
    await sim.run();

    const db = world.handle.db;
    const teamSummary = (runId: string) => {
      const run = db
        .prepare('SELECT status, score, ended_at_game_ms, last_sequence FROM match_teams WHERE id = ?')
        .get(runId) as any;
      const lost = db
        .prepare(
          "SELECT COUNT(*) AS c FROM assets WHERE run_id = ? AND condition = 'ENCRYPTED' AND role IN ('BUSINESS_PC','ERP')",
        )
        .get(runId) as any;
      const isolated = db
        .prepare("SELECT COUNT(*) AS c FROM assets WHERE run_id = ? AND connectivity != 'CONNECTED'")
        .get(runId) as any;
      return {
        status: run.status,
        score: run.score,
        endedAtGameMs: run.ended_at_game_ms,
        lostAssets: lost.c,
        isolatedNow: isolated.c,
        domainEvents: run.last_sequence,
      };
    };
    const summary: ScenarioSummary = {
      name: setup.name,
      seeds: { ...world.seeds },
      steps: sim.steps,
      gameEndMs: world.gameTime(),
      teams: { A: teamSummary(world.teams.A.runId), B: teamSummary(world.teams.B.runId) },
      maxConcurrentAlerts: sim.maxConcurrentAlerts,
      matchStatusAtEnd: world.matchStatus(),
    };
    return { summary, world, sim };
  } catch (error) {
    await world.close();
    throw error;
  }
}
