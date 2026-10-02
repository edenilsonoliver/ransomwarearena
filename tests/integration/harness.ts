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
import type { RoundCadence } from '../../apps/api/src/engine/state.js';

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
export function startTwoTeamMatch(
  h: Harness,
  seeds?: Record<string, string>,
  config?: Partial<RoundCadence>,
): StartedMatch {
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
    // O jogo real usa ondas de ate 3 ativos sorteadas por seed (horarios variaveis). Os
    // testes de integracao partem do plano SEQUENTIAL (um ataque a cada 75 s) para serem
    // deterministicos; quem testa ondas pede `{ maxAttackWaveSize: 3 }` explicitamente.
    config: { maxAttackWaveSize: 1, ...config },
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

/** True se o ativo tem o arquivo marcador (verificacao direta no banco; jogadores nao tem esse campo). */
export function hasMarker(h: Harness, assetId: string): boolean {
  return (
    h.handle.db
      .prepare("SELECT 1 AS ok FROM virtual_files WHERE asset_id = ? AND normalized_name = 'rafua'")
      .get(assetId) !== undefined
  );
}

/** Primeiro PC de negocio da run que NAO e o paciente zero (alvo "comum" para testes). */
export function ordinaryPc(h: Harness, runId: string) {
  const pz = (
    h.handle.db.prepare('SELECT patient_zero_asset_id AS id FROM run_scenarios WHERE run_id = ?').get(runId) as {
      id: string;
    }
  ).id;
  return h.snapshots
    .buildSnapshot(runId)
    .assets.find((a) => a.role === 'BUSINESS_PC' && a.assetId !== pz)!;
}

/** Primeiro ativo em ALERT de uma run, ou undefined. */
export function assetInAlert(h: Harness, runId: string) {
  return h.snapshots.buildSnapshot(runId).assets.find((a) => a.condition === 'ALERT');
}

/**
 * Envia o diagnostico CORRETO da run (lendo o gabarito direto do banco, o que
 * so um teste pode fazer). Necessario para fechar a vitoria por protecao.
 */
export function submitCorrectDiagnosis(
  h: Harness,
  match: StartedMatch,
  runId: string,
  actorId: string,
) {
  const truth = h.handle.db
    .prepare('SELECT patient_zero_asset_id AS pz, vector FROM run_scenarios WHERE run_id = ?')
    .get(runId) as { pz: string; vector: 'PHISHING' | 'USB' | 'PIRATED_SOFTWARE' };
  return h.dispatcher.dispatch(
    {
      commandId: randomUUID(),
      type: 'SUBMIT_DIAGNOSIS',
      payload: {
        patientZeroAssetId: truth.pz,
        vector: truth.vector,
        evidenceIds: [],
        justification: 'Diagnostico de teste.',
      },
    },
    { runId, matchId: match.matchId, actorId },
  );
}
