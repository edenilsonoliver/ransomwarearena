/**
 * Repositorio da rodada: ponte entre o motor PURO e o SQLite.
 *
 * Responsabilidades:
 * - hidratar `EngineRunState` a partir das tabelas;
 * - persistir o resultado de uma passagem do motor (ativos, agenda, pontuacao,
 *   eventos de dominio) em UMA transacao curta, sem I/O de rede dentro dela;
 * - atribuir a `sequence` publica dos eventos de dominio.
 *
 * O broadcast por WebSocket acontece APOS o commit, no event-publisher.
 */
import { randomUUID } from 'node:crypto';
import type { AnyPendingDomainEvent, AttackVector } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import type { EngineOutcome } from '../../engine/engine.js';
import { TerminalResolver } from './terminal-resolver.js';
import { buildPeerEncryptionLog } from '../../scenarios/siem-log-generator.js';
import { persistSiemLogs } from '../../scenarios/siem-persistence.js';
import {
  DEFAULT_CADENCE,
  type EngineAsset,
  type EngineRunState,
  type EngineScheduledEvent,
  type RoundCadence,
  type ScoreEffect,
} from '../../engine/state.js';

interface AssetRow {
  id: string;
  inventory_code: string;
  role: EngineAsset['role'];
  hostname: string;
  ip: string;
  fictional_user: string;
  condition: EngineAsset['condition'];
  connectivity: EngineAsset['connectivity'];
  alert_deadline_ms: number | null;
  revision: number;
}

interface RunRow {
  id: string;
  match_id: string;
  team_id: string;
  team_name_snapshot: string;
  status: EngineRunState['status'];
  score: number;
  revision: number;
  ended_at_game_ms: number | null;
  end_reason: string | null;
  last_sequence: number;
}

export interface PersistedEvent {
  eventId: string;
  sequence: number;
  runId: string;
  type: AnyPendingDomainEvent['type'];
  gameTimeMs: number;
  payload: unknown;
}

export class RunRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  runRow(runId: string): RunRow | undefined {
    return this.handle.db.prepare('SELECT * FROM match_teams WHERE id = ?').get(runId) as
      | RunRow
      | undefined;
  }

  /** Cadencia da sessao (config_json), com fallback para os defaults. */
  cadenceForMatch(matchId: string): RoundCadence {
    const row = this.handle.db
      .prepare('SELECT config_json FROM matches WHERE id = ?')
      .get(matchId) as { config_json: string } | undefined;
    if (!row) return { ...DEFAULT_CADENCE };
    try {
      const parsed = JSON.parse(row.config_json) as Partial<RoundCadence>;
      return { ...DEFAULT_CADENCE, ...parsed };
    } catch {
      return { ...DEFAULT_CADENCE };
    }
  }

  /** Hidrata o estado completo do motor para uma rodada. */
  loadState(runId: string): EngineRunState {
    const run = this.runRow(runId);
    if (!run) throw new Error(`Run ${runId} nao encontrada.`);

    const scenario = this.handle.db
      .prepare(
        'SELECT patient_zero_asset_id, seed, truth_json FROM run_scenarios WHERE run_id = ?',
      )
      .get(runId) as { patient_zero_asset_id: string; seed: string; truth_json: string } | undefined;
    if (!scenario) throw new Error(`Cenario da run ${runId} nao encontrado.`);
    const truth = JSON.parse(scenario.truth_json) as { protectionMarker: string };

    const assetRows = this.handle.db
      .prepare('SELECT * FROM assets WHERE run_id = ? ORDER BY inventory_code')
      .all(runId) as AssetRow[];

    const filesByAsset = new Map<string, string[]>();
    for (const row of this.handle.db
      .prepare('SELECT asset_id, normalized_name FROM virtual_files WHERE run_id = ?')
      .all(runId) as { asset_id: string; normalized_name: string }[]) {
      const list = filesByAsset.get(row.asset_id) ?? [];
      list.push(row.normalized_name);
      filesByAsset.set(row.asset_id, list);
    }

    const containmentScored = new Set(
      (
        this.handle.db
          .prepare(
            `SELECT asset_id FROM score_events
              WHERE run_id = ? AND kind IN ('FIREWALL_CONTAINMENT','NIC_CONTAINMENT')`,
          )
          .all(runId) as { asset_id: string | null }[]
      )
        .map((r) => r.asset_id)
        .filter((id): id is string => id !== null),
    );

    const scheduledRows = this.handle.db
      .prepare('SELECT id, kind, due_game_ms, asset_id, status FROM scheduled_events WHERE run_id = ?')
      .all(runId) as {
      id: string;
      kind: EngineScheduledEvent['kind'];
      due_game_ms: number;
      asset_id: string | null;
      status: EngineScheduledEvent['status'];
    }[];

    // Um ativo consumiu seu slot de ataque se ja existe um ALERT_START nao pendente.
    const attackConsumed = new Set(
      scheduledRows
        .filter(
          (s) =>
            (s.kind === 'ALERT_START' || s.kind === 'ERP_FINAL_ALERT') && s.status !== 'PENDING',
        )
        .map((s) => s.asset_id)
        .filter((id): id is string => id !== null),
    );

    const appliedScoreKeys = (
      this.handle.db
        .prepare('SELECT dedup_key FROM score_events WHERE run_id = ?')
        .all(runId) as { dedup_key: string }[]
    ).map((r) => r.dedup_key);

    // Ao menos uma criacao do marcador feita pela equipe (created_by nao nulo).
    const teamCreated = this.handle.db
      .prepare(
        `SELECT 1 AS ok FROM virtual_files
          WHERE run_id = ? AND normalized_name = ? AND origin = 'PLAYER_CREATED' LIMIT 1`,
      )
      .get(runId, truth.protectionMarker) as { ok: number } | undefined;

    const assets: EngineAsset[] = assetRows.map((r) => ({
      assetId: r.id,
      inventoryCode: r.inventory_code,
      role: r.role,
      hostname: r.hostname,
      ip: r.ip,
      fictionalUser: r.fictional_user,
      condition: r.condition,
      connectivity: r.connectivity,
      alertDeadlineMs: r.alert_deadline_ms,
      revision: r.revision,
      files: filesByAsset.get(r.id) ?? [],
      containmentScored: containmentScored.has(r.id),
      attackConsumed: attackConsumed.has(r.id),
    }));

    return {
      runId,
      status: run.status,
      score: run.score,
      cadence: this.cadenceForMatch(run.match_id),
      assets,
      scheduled: scheduledRows.map((s) => ({
        id: s.id,
        kind: s.kind,
        dueGameMs: s.due_game_ms,
        assetId: s.asset_id,
        status: s.status,
      })),
      protectionMarker: truth.protectionMarker,
      scenarioSeed: scenario.seed,
      teamCreatedMarker: teamCreated !== undefined,
      diagnosisSolved:
        this.handle.db
          .prepare(
            'SELECT 1 AS ok FROM investigation_attempts WHERE run_id = ? AND is_correct = 1 LIMIT 1',
          )
          .get(runId) !== undefined,
      patientZeroAssetId: scenario.patient_zero_asset_id,
      endedAtGameMs: run.ended_at_game_ms,
      endReason: run.end_reason,
      appliedScoreKeys,
    };
  }

  /**
   * True se a passagem do motor mudou algo que precisa ir ao banco. Alem de
   * eventos e novos agendamentos, conta as mudancas silenciosas (revisao do ativo
   * por um ataque suprimido, status de evento agendado resolvido sem efeito
   * publico): ignora-las deixaria o motor e o banco com valores diferentes.
   */
  hasChanges(before: EngineRunState, outcome: EngineOutcome): boolean {
    if (outcome.events.length > 0 || outcome.newScheduled.length > 0 || outcome.scores.length > 0) {
      return true;
    }
    const after = outcome.state;
    if (after.status !== before.status || after.score !== before.score) return true;

    const old = new Map(before.assets.map((a) => [a.assetId, a]));
    for (const a of after.assets) {
      const o = old.get(a.assetId);
      if (
        !o ||
        o.revision !== a.revision ||
        o.condition !== a.condition ||
        o.connectivity !== a.connectivity ||
        o.alertDeadlineMs !== a.alertDeadlineMs
      ) {
        return true;
      }
    }
    const statuses = new Map(before.scheduled.map((e) => [e.id, e.status]));
    return after.scheduled.some((e) => statuses.get(e.id) !== e.status);
  }

  /**
   * Persiste o resultado de uma passagem do motor. DEVE ser chamado dentro de
   * uma transacao (o chamador abre a transacao para agrupar com o recibo do
   * comando). Devolve os eventos ja numerados, para publicacao pos-commit.
   */
  persistOutcome(
    outcome: EngineOutcome,
    context: { actorId: string | null; createdFileName?: { assetId: string; display: string; normalized: string } },
  ): PersistedEvent[] {
    const { state } = outcome;
    const db = this.handle.db;

    // 1. Ativos (condicao, conectividade, prazo, revisao).
    const updateAsset = db.prepare(
      `UPDATE assets SET condition = ?, connectivity = ?, alert_deadline_ms = ?, revision = ?
        WHERE id = ?`,
    );
    for (const asset of state.assets) {
      updateAsset.run(
        asset.condition,
        asset.connectivity,
        asset.alertDeadlineMs,
        asset.revision,
        asset.assetId,
      );
    }

    // 1b. Contencao desfeita pelo agente: a regra de firewall simulada some junto
    // (UNIQUE(asset_id) impediria registrar uma nova contencao do mesmo host).
    const dropFirewallRule = db.prepare('DELETE FROM firewall_rules WHERE asset_id = ?');
    for (const event of outcome.events) {
      if (event.type === 'ASSET_PROTECTION_REMOVED' && event.payload.method === 'FIREWALL') {
        dropFirewallRule.run(event.payload.assetId);
      }
    }

    // 2. Arquivo criado pelo jogador (idempotente pela UNIQUE do schema).
    if (context.createdFileName) {
      const { assetId, display, normalized } = context.createdFileName;
      const exists = db
        .prepare(
          `SELECT 1 AS ok FROM virtual_files
            WHERE asset_id = ? AND virtual_directory = 'C:\\' AND normalized_name = ?`,
        )
        .get(assetId, normalized) as { ok: number } | undefined;
      if (!exists) {
        db.prepare(
          `INSERT INTO virtual_files
             (id, run_id, asset_id, normalized_name, display_name, virtual_directory,
              created_by, created_at_game_ms, origin)
           VALUES (?, ?, ?, ?, ?, 'C:\\', ?, ?, 'PLAYER_CREATED')`,
        ).run(
          randomUUID(),
          state.runId,
          assetId,
          normalized,
          display,
          context.actorId,
          outcome.events.at(-1)?.gameTimeMs ?? 0,
        );
      }
    }

    // 3. Eventos agendados: novos inseridos, existentes atualizados de status.
    const insertScheduled = db.prepare(
      `INSERT INTO scheduled_events (id, run_id, due_game_ms, kind, asset_id, status, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, '{}')`,
    );
    const newIds = new Set(outcome.newScheduled.map((s) => s.id));
    for (const ev of outcome.newScheduled) {
      insertScheduled.run(ev.id, state.runId, ev.dueGameMs, ev.kind, ev.assetId, ev.status);
    }
    const updateScheduled = db.prepare('UPDATE scheduled_events SET status = ? WHERE id = ?');
    for (const ev of state.scheduled) {
      if (newIds.has(ev.id)) continue;
      updateScheduled.run(ev.status, ev.id);
    }

    // 4. Pontuacao: score_events e a fonte contabil; match_teams.score e projecao.
    this.appendScoreEvents(state.runId, outcome.scores, context.actorId);

    // 5. Rodada (status, projecao de score, resultado terminal).
    const projected = this.projectScore(state.runId);
    db.prepare(
      `UPDATE match_teams
          SET status = ?, score = ?, revision = revision + 1,
              ended_at_game_ms = ?, end_reason = ?
        WHERE id = ?`,
    ).run(state.status, projected, state.endedAtGameMs, state.endReason, state.runId);

    // Quando a ultima rodada termina, a SESSAO termina junto (FR-015): o relogio
    // para e o scheduler deixa de varre-la.
    if (state.status !== 'ACTIVE') {
      const run = this.runRow(state.runId);
      if (run) new TerminalResolver(this.handle).finishMatchIfAllRunsEnded(run.match_id);
    }

    // 5b. Host criptografado => o SIEM ganha o registro dessa criptografia, com o
    // horario real (elo 6 da cadeia causal; nunca pre-gerado).
    this.recordEncryptionLogs(state, outcome.events);

    // 6. Eventos de dominio numerados na mesma transacao.
    return this.appendDomainEvents(state.runId, outcome.events);
  }

  private recordEncryptionLogs(
    state: EngineRunState,
    events: readonly AnyPendingDomainEvent[],
  ): void {
    const encrypted = events.filter((e) => e.type === 'ASSET_ENCRYPTED');
    if (encrypted.length === 0) return;

    const scenario = this.handle.db
      .prepare('SELECT seed, vector, truth_json FROM run_scenarios WHERE run_id = ?')
      .get(state.runId) as { seed: string; vector: string; truth_json: string } | undefined;
    if (!scenario) return;
    const marker = (JSON.parse(scenario.truth_json) as { protectionMarker: string }).protectionMarker;

    const logs = [];
    for (const event of encrypted) {
      if (event.type !== 'ASSET_ENCRYPTED') continue;
      const asset = state.assets.find((a) => a.assetId === event.payload.assetId);
      if (!asset) continue;
      logs.push(
        buildPeerEncryptionLog({
          runId: state.runId,
          seed: scenario.seed,
          vector: scenario.vector as AttackVector,
          protectionMarker: marker,
          asset: {
            assetId: asset.assetId,
            inventoryCode: asset.inventoryCode,
            role: asset.role,
            hostname: asset.hostname,
            ip: asset.ip,
            fictionalUser: asset.fictionalUser,
          },
          gameTimeMs: event.gameTimeMs,
        }),
      );
    }
    persistSiemLogs(this.handle, logs);
  }

  /** Insere score_events respeitando a UNIQUE(dedup_key) — idempotente. */
  appendScoreEvents(runId: string, effects: readonly ScoreEffect[], actorId: string | null): void {
    const insert = this.handle.db.prepare(
      `INSERT INTO score_events
         (id, run_id, actor_id, asset_id, kind, points, dedup_key, created_at_game_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const effect of effects) {
      const exists = this.handle.db
        .prepare('SELECT 1 AS ok FROM score_events WHERE dedup_key = ?')
        .get(effect.dedupKey) as { ok: number } | undefined;
      if (exists) continue;
      insert.run(
        randomUUID(),
        runId,
        actorId,
        effect.assetId,
        effect.kind,
        effect.points,
        effect.dedupKey,
        0,
      );
    }
  }

  /** Soma auditavel de `score_events` — projecao de `match_teams.score` (T054). */
  projectScore(runId: string): number {
    const row = this.handle.db
      .prepare('SELECT COALESCE(SUM(points), 0) AS total FROM score_events WHERE run_id = ?')
      .get(runId) as { total: number };
    return Math.max(0, row.total);
  }

  /** Atribui sequencias monotonicas e grava os eventos de dominio publicos. */
  appendDomainEvents(
    runId: string,
    events: readonly AnyPendingDomainEvent[],
  ): PersistedEvent[] {
    if (events.length === 0) return [];
    const current = this.handle.db
      .prepare('SELECT last_sequence AS seq FROM match_teams WHERE id = ?')
      .get(runId) as { seq: number };

    const insert = this.handle.db.prepare(
      `INSERT INTO domain_events
         (id, run_id, sequence, type, public_payload_json, game_time_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    const out: PersistedEvent[] = [];
    let seq = current.seq;
    for (const event of events) {
      seq += 1;
      const eventId = randomUUID();
      insert.run(
        eventId,
        runId,
        seq,
        event.type,
        JSON.stringify(event.payload),
        event.gameTimeMs,
        new Date().toISOString(),
      );
      out.push({
        eventId,
        sequence: seq,
        runId,
        type: event.type,
        gameTimeMs: event.gameTimeMs,
        payload: event.payload,
      });
    }

    this.handle.db.prepare('UPDATE match_teams SET last_sequence = ? WHERE id = ?').run(seq, runId);
    return out;
  }

  currentSequence(runId: string): number {
    const row = this.handle.db
      .prepare('SELECT last_sequence AS seq FROM match_teams WHERE id = ?')
      .get(runId) as { seq: number } | undefined;
    return row?.seq ?? 0;
  }
}
