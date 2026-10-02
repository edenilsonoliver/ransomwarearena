/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * "Mundo" da simulacao: banco SQLite temporario, a aplicacao Fastify REAL, o
 * scheduler REAL (dirigido a mao) e um relogio falso so para `Date`.
 *
 * O relogio falso faz o tempo de jogo andar exatamente o que o teste mandar
 * (sem deriva de ms e sem esperar), sem alterar nenhum codigo de producao: o
 * `ClockService`, as sessoes e os checkpoints leem `new Date()`.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import { buildApp } from '../../apps/api/src/app.js';
import { openAndMigrate, type DatabaseHandle } from '../../apps/api/src/db/connection.js';
import type { GameScheduler } from '../../apps/api/src/engine/scheduler.js';
import { hashPassword } from '../../apps/api/src/modules/identity/password.js';
import { ClockService } from '../../apps/api/src/modules/matches/clock-service.js';
import { CommandDispatcher } from '../../apps/api/src/modules/matches/command-dispatcher.js';
import { MatchStartService } from '../../apps/api/src/modules/matches/match-start.js';
import type { EventPublisher } from '../../apps/api/src/modules/realtime/event-publisher.js';
import { seededRandom } from '../../apps/api/src/engine/attack-schedule.js';
import { Client, type TranscriptEntry } from './client.js';

/**
 * UUIDs deterministicos (ver `setup.ts`): a mesma seed gera os mesmos ids, entao
 * a partida inteira se repete identica.
 */
function installDeterministicIds(seed: string): void {
  const next = seededRandom(`${seed}:uuid`);
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join('');
  (globalThis as any).__simUuid = () =>
    `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(next() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** Instante (fake) de referencia: usuarios e lobby nascem aqui. */
export const T0 = Date.UTC(2026, 2, 16, 10, 0, 0);
export const PASSWORD = 'senha-sim-123456';

export interface MatchConfig {
  roundDurationMs?: number;
  firstAlertMs?: number;
  alertIntervalMs?: number;
  containmentWindowMs?: number;
  erpAlertDelayMs?: number;
  erpWindowMs?: number;
  containmentTtlMinMs?: number;
  containmentTtlMaxMs?: number;
  reattackDelayMs?: number;
}

export interface WorldOptions {
  seedA?: string;
  seedB?: string;
  playersPerTeam?: number;
  config?: MatchConfig;
  /** `service`: seeds fixas (reprodutivel). `http`: POST /start, seed aleatoria. */
  startVia?: 'service' | 'http';
  /** Tempo de lobby (ms de relogio falso) antes do inicio. */
  lobbyMs?: number;
}

export interface Team {
  key: 'A' | 'B';
  teamId: string;
  name: string;
  runId: string;
  players: Client[];
  playerIds: string[];
}

export class World {
  readonly transcript: TranscriptEntry[] = [];
  /** Excecoes que o scheduler engoliria (`advanceRun`), registradas pelo espiao. */
  readonly advanceErrors: { atMs: number; message: string }[] = [];

  handle!: DatabaseHandle;
  app!: FastifyInstance;
  publisher!: EventPublisher;
  scheduler!: GameScheduler;

  admin!: Client;
  facilitator!: Client;
  /** Facilitador que NAO foi atribuido a partida (sondas de autorizacao). */
  outsiderFacilitator!: Client;
  adminId = '';
  facilitatorId = '';
  outsiderFacilitatorId = '';

  matchId = '';
  teams!: { A: Team; B: Team };
  seeds: Record<'A' | 'B', string> = { A: '', B: '' };
  startedAtWall = 0;

  private dir = '';
  private dbPath = '';
  private opts!: Required<Pick<WorldOptions, 'playersPerTeam' | 'startVia' | 'lobbyMs'>> &
    WorldOptions;

  static async create(options: WorldOptions = {}): Promise<World> {
    const world = new World();
    await world.init(options);
    return world;
  }

  // ------------------------------------------------------------------ infra

  private async init(options: WorldOptions): Promise<void> {
    this.opts = { playersPerTeam: 4, startVia: 'service', lobbyMs: 90_000, ...options };
    process.env.ACME_COOKIE_SECURE = 'false';
    process.env.ACME_LOG_LEVEL = 'silent';

    installDeterministicIds(`${options.seedA ?? 'a'}|${options.seedB ?? 'b'}`);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);

    this.dir = mkdtempSync(join(tmpdir(), 'acme-sim-'));
    this.dbPath = join(this.dir, 'arena.sqlite');
    await this.boot();
    this.spyOnAdvanceRun();

    await this.createStaff();
    await this.createTeamsAndMatch();
  }

  private async boot(): Promise<void> {
    this.handle = await openAndMigrate(this.dbPath);
    const built = await buildApp(this.handle);
    this.app = built.app;
    this.publisher = built.publisher;
    this.scheduler = built.scheduler;
    await this.app.ready();
  }

  /**
   * O scheduler de producao engole excecoes por run (para uma run com problema
   * nao parar as outras). Aqui elas viram achados: espiamos `advanceRun`.
   */
  private spyOnAdvanceRun(): void {
    const original = CommandDispatcher.prototype.advanceRun;
    const errors = this.advanceErrors;
    vi.spyOn(CommandDispatcher.prototype, 'advanceRun').mockImplementation(function (
      this: CommandDispatcher,
      ...args: Parameters<typeof original>
    ) {
      try {
        return original.apply(this, args);
      } catch (error) {
        errors.push({
          atMs: Date.now(),
          message: error instanceof Error ? (error.stack ?? error.message) : String(error),
        });
        throw error;
      }
    });
  }

  /** Reinicio de processo: fecha tudo e reabre o MESMO arquivo (RecoveryService roda). */
  async restart(): Promise<void> {
    for (const team of [this.teams.A, this.teams.B]) {
      for (const player of team.players) player.closeWs();
    }
    await this.app.close();
    this.handle.close();
    await this.boot();
  }

  async close(): Promise<void> {
    try {
      for (const team of this.teams ? [this.teams.A, this.teams.B] : []) {
        for (const player of team.players) player.closeWs();
      }
      await this.app.close();
      this.handle.close();
    } finally {
      delete (globalThis as any).__simUuid;
      vi.restoreAllMocks();
      vi.useRealTimers();
      rmSync(this.dir, { recursive: true, force: true });
    }
  }

  // ------------------------------------------------------------------ tempo

  /** Relogio falso (ms epoch). */
  now(): number {
    return Date.now();
  }

  /** Move o relogio de parede falso para `ms` (nunca para tras). */
  setWall(ms: number): void {
    if (ms < Date.now()) throw new Error(`relogio nao pode voltar (${ms} < ${Date.now()})`);
    vi.setSystemTime(ms);
  }

  /** Tempo de jogo autoritativo da partida (ms). */
  gameTime(): number {
    return new ClockService(this.handle).gameTimeMs(this.matchId);
  }

  matchStatus(): string {
    return (
      this.handle.db.prepare('SELECT status FROM matches WHERE id = ?').get(this.matchId) as {
        status: string;
      }
    ).status;
  }

  /** Um ciclo do scheduler de producao, no instante falso corrente. */
  tick(): void {
    this.scheduler.tick(Date.now());
  }

  // ------------------------------------------------------------------ montagem

  private client(label: string): Client {
    return new Client(() => this.app, label, this.transcript, () => Date.now());
  }

  private async insertStaff(
    login: string,
    role: 'ADMIN' | 'FACILITATOR',
  ): Promise<string> {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.handle.db
      .prepare(
        `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                            must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      )
      .run(id, login, login, await hashPassword(PASSWORD), role, now, now);
    return id;
  }

  private async createStaff(): Promise<void> {
    this.adminId = await this.insertStaff('sim.admin', 'ADMIN');
    this.facilitatorId = await this.insertStaff('sim.facilitador', 'FACILITATOR');
    this.outsiderFacilitatorId = await this.insertStaff('sim.facilitador2', 'FACILITATOR');

    this.admin = this.client('admin');
    this.facilitator = this.client('facilitador');
    this.outsiderFacilitator = this.client('facilitador-externo');
    for (const [c, login] of [
      [this.admin, 'sim.admin'],
      [this.facilitator, 'sim.facilitador'],
      [this.outsiderFacilitator, 'sim.facilitador2'],
    ] as const) {
      const res = await c.loginAs(login, PASSWORD);
      if (res.status !== 200) throw new Error(`login de ${login} falhou: ${res.body}`);
    }
  }

  private async createTeamsAndMatch(): Promise<void> {
    const n = this.opts.playersPerTeam;

    // Time A: contas criadas uma a uma pela API de admin + equipe com memberIds.
    const idsA: string[] = [];
    for (let i = 1; i <= n; i += 1) {
      const res = await this.admin.call('POST', '/api/admin/users', {
        displayName: `Jogador A${i}`,
        login: `sim.a${i}`,
        password: PASSWORD,
        role: 'PLAYER',
      });
      if (res.status !== 201) throw new Error(`criar sim.a${i}: ${res.status} ${res.body}`);
      idsA.push(res.json.userId);
    }
    const teamA = await this.admin.call('POST', '/api/admin/teams', {
      name: 'Equipe Alfa',
      memberIds: idsA,
    });
    if (teamA.status !== 201) throw new Error(`criar time A: ${teamA.status} ${teamA.body}`);

    // Time B: importacao em lote por CSV (cria a equipe e as contas).
    const rows = ['nome;login;senha;papel;equipe'];
    for (let i = 1; i <= n; i += 1) {
      rows.push(`Jogador B${i};sim.b${i};${PASSWORD};jogador;Equipe Beta`);
    }
    const imported = await this.admin.call('POST', '/api/admin/users/import', {
      csv: rows.join('\n'),
    });
    if (imported.status !== 201) throw new Error(`importar CSV: ${imported.status} ${imported.body}`);

    const teams = await this.admin.call('GET', '/api/admin/teams');
    const beta = (teams.json.teams as any[]).find((t) => t.name === 'Equipe Beta');
    if (!beta) throw new Error('Equipe Beta nao encontrada apos a importacao');

    const mk = (key: 'A' | 'B', teamId: string, name: string, prefix: string): Team => ({
      key,
      teamId,
      name,
      runId: '',
      playerIds: [],
      players: Array.from({ length: n }, (_, i) => this.client(`${prefix}${i + 1}`)),
    });
    this.teams = {
      A: mk('A', teamA.json.teamId, 'Equipe Alfa', 'A'),
      B: mk('B', beta.teamId, 'Equipe Beta', 'B'),
    };

    // Sessao criada pelo facilitador (vira facilitador atribuido da partida).
    const created = await this.facilitator.call('POST', '/api/matches', {
      title: 'Simulacao 4x4',
      teamIds: [this.teams.A.teamId, this.teams.B.teamId],
      ...(this.opts.config ? { config: this.opts.config } : {}),
    });
    if (created.status !== 201) throw new Error(`criar partida: ${created.status} ${created.body}`);
    this.matchId = created.json.matchId;
  }

  /** Todos os jogadores logam, leem /auth/me, listam partidas e confirmam prontidao. */
  async enterLobby(skipReady: string[] = []): Promise<void> {
    for (const team of [this.teams.A, this.teams.B]) {
      for (const [i, player] of team.players.entries()) {
        const login = `sim.${team.key.toLowerCase()}${i + 1}`;
        const res = await player.loginAs(login, PASSWORD);
        if (res.status !== 200) throw new Error(`login de ${login}: ${res.status} ${res.body}`);
        await player.call('GET', '/api/auth/me');
        await player.call('GET', '/api/matches');
        if (!skipReady.includes(login)) {
          await player.call('POST', `/api/matches/${this.matchId}/ready`, {});
        }
      }
    }
  }

  /** Inicia a partida e resolve runId/jogadores de cada equipe. */
  async start(): Promise<void> {
    this.setWall(T0 + this.opts.lobbyMs);
    this.startedAtWall = Date.now();

    if (this.opts.startVia === 'http') {
      const res = await this.facilitator.call('POST', `/api/matches/${this.matchId}/start`, {});
      if (res.status !== 200) throw new Error(`start HTTP: ${res.status} ${res.body}`);
    } else {
      const seedA = this.opts.seedA ?? randomUUID();
      const seedB = this.opts.seedB ?? randomUUID();
      new MatchStartService(this.handle, this.publisher).start(this.matchId, this.facilitatorId, {
        seeds: { [this.teams.A.teamId]: seedA, [this.teams.B.teamId]: seedB },
      });
    }

    for (const team of [this.teams.A, this.teams.B]) {
      const row = this.handle.db
        .prepare('SELECT id FROM match_teams WHERE match_id = ? AND team_id = ?')
        .get(this.matchId, team.teamId) as { id: string };
      team.runId = row.id;
      team.playerIds = team.players.map((p) => p.userId);
      this.seeds[team.key] = (
        this.handle.db
          .prepare('SELECT seed FROM run_scenarios WHERE run_id = ?')
          .get(row.id) as { seed: string }
      ).seed;
    }
  }

  // ------------------------------------------------------------------ gabarito

  /** Gabarito PRIVADO da run (so a simulacao le; jogadores nao tem acesso). */
  truth(runId: string): {
    seed: string;
    patientZeroAssetId: string;
    vector: string;
    targetOrder: string[];
    marker: string;
  } {
    const row = this.handle.db
      .prepare(
        'SELECT seed, patient_zero_asset_id, vector, target_order_json, truth_json FROM run_scenarios WHERE run_id = ?',
      )
      .get(runId) as any;
    return {
      seed: row.seed,
      patientZeroAssetId: row.patient_zero_asset_id,
      vector: row.vector,
      targetOrder: JSON.parse(row.target_order_json),
      marker: JSON.parse(row.truth_json).protectionMarker,
    };
  }
}
