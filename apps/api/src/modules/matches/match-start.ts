/**
 * Inicio atomico da sessao (T047) — FR-007, FR-010, FR-011, FR-017.
 *
 * Em UMA transacao:
 *   1. valida a elegibilidade (>= 2 equipes, cada uma com jogador habilitado);
 *   2. congela a composicao de participantes em `match_participants`;
 *   3. cria os 13 ativos POR EQUIPE (instancias isoladas, `run_id` proprio);
 *   4. gera o cenario privado de cada equipe (paciente zero, vetor, ordem);
 *   5. semeia arquivos ficticios + marcador do paciente zero;
 *   6. agenda a fila de alertas e o timeout da rodada;
 *   7. inicia o relogio — o cronometro so comeca AQUI (FR-011).
 *
 * Os eventos `RUN_STARTED` sao publicados apos o commit.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { planInitialSchedule } from '../../engine/attack-schedule.js';
import { generatePrivateScenario } from '../../scenarios/scenario-generator.js';
import { generateSiemLogs } from '../../scenarios/siem-log-generator.js';
import { persistSiemLogs } from '../../scenarios/siem-persistence.js';
import { initializeAssets, seedVirtualFiles } from '../workstations/asset-initializer.js';
import { HttpError } from '../identity/auth-middleware.js';
import { TeamsService } from '../teams/teams-service.js';
import type { EventPublisher } from '../realtime/event-publisher.js';
import { SnapshotService } from '../realtime/snapshot-service.js';
import { ClockService } from './clock-service.js';
import { MatchLifecycle } from './match-lifecycle.js';
import { RunRepository } from './run-repository.js';

export interface StartResult {
  matchId: string;
  runs: { runId: string; teamId: string; teamName: string }[];
}

export class MatchStartService {
  private readonly lifecycle: MatchLifecycle;
  private readonly teams: TeamsService;
  private readonly clock: ClockService;
  private readonly snapshots: SnapshotService;
  private readonly repo: RunRepository;

  constructor(
    private readonly handle: DatabaseHandle,
    private readonly publisher: EventPublisher,
  ) {
    this.lifecycle = new MatchLifecycle(handle);
    this.teams = new TeamsService(handle);
    this.clock = new ClockService(handle);
    this.snapshots = new SnapshotService(handle);
    this.repo = new RunRepository(handle);
  }

  /**
   * Inicia a sessao. `forceWithAbsent` corresponde a confirmacao explicita do
   * facilitador para iniciar mesmo com jogadores ausentes (FR-010).
   * `seeds` permite cenarios determinísticos em ambiente de teste/QA.
   */
  start(
    matchId: string,
    actorId: string,
    options: { forceWithAbsent?: boolean; seeds?: Record<string, string> } = {},
  ): StartResult {
    const match = this.lifecycle.get(matchId);
    if (match.status === 'RUNNING' || match.status === 'PAUSED') {
      throw new HttpError(409, 'ALREADY_STARTED', 'Sessao ja iniciada.');
    }
    if (match.status !== 'DRAFT' && match.status !== 'LOBBY') {
      throw new HttpError(409, 'INVALID_TRANSITION', 'Sessao nao pode ser iniciada.');
    }

    const eligibility = this.lifecycle.startEligibility(matchId);
    if (!eligibility.eligible) {
      throw new HttpError(
        409,
        'NOT_ELIGIBLE',
        eligibility.reason ?? 'Sessao nao elegivel para inicio.',
      );
    }

    const runs: { runId: string; teamId: string; teamName: string }[] = [];
    const startedAt = new Date();

    this.handle.transaction(() => {
      for (const teamId of eligibility.teamIds) {
        const team = this.teams.get(teamId)!;
        const runRow = this.handle.db
          .prepare('SELECT id FROM match_teams WHERE match_id = ? AND team_id = ?')
          .get(matchId, teamId) as { id: string } | undefined;
        if (!runRow) throw new HttpError(500, 'RUN_MISSING', 'Rodada da equipe nao encontrada.');
        const runId = runRow.id;

        // 2. Congela a composicao: um usuario representa uma unica equipe (FR-007).
        const players = this.teams.eligiblePlayers(teamId);
        if (players.length === 0 && !options.forceWithAbsent) {
          throw new HttpError(409, 'NOT_ELIGIBLE', 'Equipe sem jogador habilitado.');
        }
        for (const player of players) {
          const taken = this.handle.db
            .prepare('SELECT 1 AS ok FROM match_participants WHERE match_id = ? AND user_id = ?')
            .get(matchId, player.userId) as { ok: number } | undefined;
          if (taken) continue; // ja alocado por outra equipe: uma equipe por sessao
          this.handle.db
            .prepare(
              `INSERT INTO match_participants
                 (id, match_id, run_id, user_id, display_name_snapshot, ready_at, rules_ack_version)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              randomUUID(),
              matchId,
              runId,
              player.userId,
              player.displayName,
              this.lifecycle.isReady(matchId, player.userId) ? startedAt.toISOString() : null,
              'v1',
            );
        }

        // 3. Instancia isolada dos 13 ativos desta equipe.
        const assets = initializeAssets(this.handle, runId);

        // 4. Cenario privado desta equipe (independente das demais, FR-020).
        const scenario = generatePrivateScenario({
          runId,
          assets,
          ...(options.seeds?.[teamId] ? { seed: options.seeds[teamId] } : {}),
        });

        this.handle.db
          .prepare(
            `INSERT INTO run_scenarios
               (run_id, seed, patient_zero_asset_id, vector, target_order_json, truth_json, template_version)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            runId,
            scenario.seed,
            scenario.patientZeroAssetId,
            scenario.vector,
            JSON.stringify(scenario.targetOrder),
            JSON.stringify(scenario.truth),
            scenario.templateVersion,
          );

        // 5. Arquivos pre-existentes + marcador do paciente zero.
        seedVirtualFiles(
          this.handle,
          runId,
          assets,
          scenario.patientZeroAssetId,
          scenario.truth.protectionMarker,
        );

        // 5b. Eventos sinteticos do SIEM (T070). Gerados AQUI, no inicio, para
        // que toda pista essencial exista desde o instante zero (FR-043); a
        // entrega ao cliente e limitada por `available_at_game_ms`.
        const cadenceForLogs = this.repo.cadenceForMatch(matchId);
        persistSiemLogs(
          this.handle,
          generateSiemLogs({
            runId,
            seed: scenario.seed,
            vector: scenario.vector,
            patientZeroAssetId: scenario.patientZeroAssetId,
            protectionMarker: scenario.truth.protectionMarker,
            targetOrder: scenario.targetOrder,
            assets,
            cadence: cadenceForLogs,
          }),
        );

        // 6. Fila de alertas dos 9 PCs vulneraveis + timeout da rodada.
        const cadence = this.repo.cadenceForMatch(matchId);
        const insertSched = this.handle.db.prepare(
          `INSERT INTO scheduled_events (id, run_id, due_game_ms, kind, asset_id, status, payload_json)
           VALUES (?, ?, ?, ?, ?, 'PENDING', '{}')`,
        );
        // Ondas sorteadas pela seed DESTA equipe: cada equipe sofre rajadas diferentes.
        for (const planned of planInitialSchedule(scenario.targetOrder, cadence, scenario.seed)) {
          insertSched.run(randomUUID(), runId, planned.dueGameMs, planned.kind, planned.assetId);
        }

        this.handle.db
          .prepare("UPDATE match_teams SET status = 'ACTIVE', score = 0 WHERE id = ?")
          .run(runId);

        runs.push({ runId, teamId, teamName: team.name });
      }

      // 7. O cronometro comeca somente agora (FR-011).
      this.clock.start(matchId, startedAt);
      this.lifecycle.audit(actorId, 'MATCH_STARTED', matchId, {
        teams: eligibility.teamIds.length,
        forceWithAbsent: options.forceWithAbsent === true,
      });
    });

    // Publicacao pos-commit: cada equipe recebe seu proprio snapshot inicial.
    for (const run of runs) {
      const snapshot = this.snapshots.buildSnapshot(run.runId);
      const persisted = this.handle.transaction(() =>
        this.repo.appendDomainEvents(run.runId, [
          { type: 'RUN_STARTED', gameTimeMs: 0, payload: { snapshot } },
        ]),
      );
      this.publisher.publishCommitted(persisted);
    }

    return { matchId, runs };
  }
}
