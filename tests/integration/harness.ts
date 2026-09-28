/**
 * Harness de integracao: banco real (SQLite em arquivo temporario), motor real,
 * publisher real. Sem HTTP — os testes exercitam os servicos diretamente, com o
 * relogio de jogo controlado por manipulacao explicita de `matches`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openAndMigrate, type DatabaseHandle } from '../../apps/api/src/db/connection.js';
import { EventPublisher } from '../../apps/api/src/modules/realtime/event-publisher.js';
import { CommandDispatcher } from '../../apps/api/src/modules/matches/command-dispatcher.js';
import { MatchLifecycle } from '../../apps/api/src/modules/matches/match-lifecycle.js';
import { MatchStartService } from '../../apps/api/src/modules/matches/match-start.js';
import { TeamsService } from '../../apps/api/src/modules/teams/teams-service.js';
import { SnapshotService } from '../../apps/api/src/modules/realtime/snapshot-service.js';
import { RunRepository } from '../../apps/api/src/modules/matches/run-repository.js';
import { ClockService } from '../../apps/api/src/modules/matches/clock-service.js';

export interface Harness {
  handle: DatabaseHandle;
  publisher: EventPublisher;
  dispatcher: CommandDispatcher;
  lifecycle: MatchLifecycle;
  starter: MatchStartService;
  teams: TeamsService;
  snapshots: SnapshotService;
  repo: RunRepository;
  clock: ClockService;
  dir: string;
  cleanup(): void;
  /** Cria um usuario diretamente (a camada de identidade tem testes proprios). */
  createUser(displayName: string, role?: 'ADMIN' | 'FACILITATOR' | 'PLAYER'): string;
  /** Define o tempo de jogo da sessao de forma deterministica. */
  setGameTime(matchId: string, gameTimeMs: number): void;
}

export async function createHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'acme-it-'));
  const handle = await openAndMigrate(join(dir, 'arena.sqlite'));
  const publisher = new EventPublisher();

  const h: Harness = {
    handle,
    publisher,
    dispatcher: new CommandDispatcher(handle, publisher),
    lifecycle: new MatchLifecycle(handle),
    starter: new MatchStartService(handle, publisher),
    teams: new TeamsService(handle),
    snapshots: new SnapshotService(handle),
    repo: new RunRepository(handle),
    clock: new ClockService(handle),
    dir,
    cleanup() {
      handle.close();
      rmSync(dir, { recursive: true, force: true });
    },
    createUser(displayName, role = 'PLAYER') {
      const id = randomUUID();
      const now = new Date().toISOString();
      handle.db
        .prepare(
          `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                              must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, 'scrypt$placeholder', ?, 1, 0, ?, ?)`,
        )
        .run(id, displayName, `${displayName.toLowerCase()}-${id.slice(0, 8)}`, role, now, now);
      return id;
    },
    /**
     * Ancora o relogio no passado para que `gameTimeMs()` devolva exatamente o
     * valor pedido — equivalente a um relogio falso, sem esperar tempo real.
     */
    setGameTime(matchId, gameTimeMs) {
      handle.db
        .prepare(
          `UPDATE matches SET active_elapsed_ms = ?, clock_anchor_utc = ?, status = 'RUNNING'
             WHERE id = ?`,
        )
        .run(gameTimeMs, new Date().toISOString(), matchId);
    },
  };

  return h;
}

export interface StartedMatch {
  matchId: string;
  facilitatorId: string;
  teamA: { teamId: string; runId: string; players: string[] };
  teamB: { teamId: string; runId: string; players: string[] };
}

/** Cria 2 equipes de 2 jogadores, uma sessao, e inicia a partida. */
export function startTwoTeamMatch(h: Harness, seeds?: Record<string, string>): StartedMatch {
  const facilitatorId = h.createUser('facilitador', 'FACILITATOR');
  const teamA = h.teams.create({ name: `Equipe A ${randomUUID().slice(0, 6)}` });
  const teamB = h.teams.create({ name: `Equipe B ${randomUUID().slice(0, 6)}` });

  const playersA = [h.createUser('jogadorA1'), h.createUser('jogadorA2')];
  const playersB = [h.createUser('jogadorB1'), h.createUser('jogadorB2')];
  for (const p of playersA) h.teams.addMember(teamA.teamId, p);
  for (const p of playersB) h.teams.addMember(teamB.teamId, p);

  const match = h.lifecycle.create({
    title: 'Sessao de teste',
    teamIds: [teamA.teamId, teamB.teamId],
    createdBy: facilitatorId,
  });
  h.lifecycle.openLobby(match.matchId);
  for (const p of [...playersA, ...playersB]) h.lifecycle.markReady(match.matchId, p);

  const started = h.starter.start(match.matchId, facilitatorId, seeds ? { seeds } : {});
  const runA = started.runs.find((r) => r.teamId === teamA.teamId)!;
  const runB = started.runs.find((r) => r.teamId === teamB.teamId)!;

  return {
    matchId: match.matchId,
    facilitatorId,
    teamA: { teamId: teamA.teamId, runId: runA.runId, players: playersA },
    teamB: { teamId: teamB.teamId, runId: runB.runId, players: playersB },
  };
}

/** Avanca o tempo de jogo e processa os eventos vencidos das duas runs. */
export function advanceTo(h: Harness, match: StartedMatch, gameTimeMs: number): void {
  h.setGameTime(match.matchId, gameTimeMs);
  h.dispatcher.advanceRun(match.teamA.runId, match.matchId);
  h.dispatcher.advanceRun(match.teamB.runId, match.matchId);
}

/** Primeiro ativo em ALERT de uma run, ou undefined. */
export function assetInAlert(h: Harness, runId: string) {
  return h.snapshots.buildSnapshot(runId).assets.find((a) => a.condition === 'ALERT');
}
