/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Invariantes verificados sobre o banco, o snapshot e os eventos de dominio.
 *
 * Cada regra tem um CODIGO estavel (`INV_*`): o relatorio mostra quantas vezes
 * cada uma foi avaliada e quais foram violadas. O checador guarda o minimo de
 * historico (eventos ja vistos, ultimo tempo, revisoes) para checar propriedades
 * temporais como monotonicidade e a sequencia de estados de cada ativo.
 */
import { FORBIDDEN_PLAYER_FIELDS } from '@acme/contracts';
import { advanceTime } from '../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE, type RoundCadence } from '../../apps/api/src/engine/state.js';
import { RunRepository } from '../../apps/api/src/modules/matches/run-repository.js';
import { Client, type WsEvent } from './client.js';
import type { Findings } from './findings.js';
import type { World } from './world.js';

type AssetPhase = 'NORMAL' | 'ALERT' | 'CONTAINED' | 'ENCRYPTED';

interface AssetRow {
  id: string;
  run_id: string;
  inventory_code: string;
  role: string;
  condition: string;
  connectivity: string;
  alert_deadline_ms: number | null;
  revision: number;
  has_marker: number;
  marker_at: number | null;
  file_count: number;
  rules: number;
}

interface SchedRow {
  id: string;
  due_game_ms: number;
  kind: string;
  asset_id: string | null;
  status: string;
}

interface RunCtx {
  runId: string;
  label: string;
  marker: string;
  patientZeroAssetId: string;
  lastSeq: number;
  lastEventGameMs: number;
  ended: boolean;
  runEndedStatus: string | null;
  phase: Map<string, AssetPhase>;
  lastDeadline: Map<string, number>;
  containedAt: Map<string, number>;
  containedMethod: Map<string, string>;
  scored: Set<string>;
  encrypted: Set<string>;
  eventsByAsset: Map<string, { type: string; gameTimeMs: number }[]>;
  runningScore: number;
  revisions: Map<string, number>;
  prevScore: number;
  /** Eventos ja vistos, por sequencia (usado na paridade com o WebSocket). */
  seenPayloads: Map<number, string>;
}

export interface CheckOptions {
  /** True logo apos um `tick()` do scheduler: nada pode estar vencido. */
  afterTick: boolean;
}

export class InvariantChecker {
  private readonly runs = new Map<string, RunCtx>();
  private prevGameTime = 0;
  private prevMatchStatus = 'RUNNING';
  private leakCursor = 0;
  private readonly frameCursor = new Map<string, number>();
  private readonly cadence: RoundCadence;

  constructor(
    private readonly world: World,
    private readonly findings: Findings,
    private readonly scenario: string,
  ) {
    const row = world.handle.db
      .prepare('SELECT config_json FROM matches WHERE id = ?')
      .get(world.matchId) as { config_json: string };
    this.cadence = { ...DEFAULT_CADENCE, ...JSON.parse(row.config_json) };
  }

  // ------------------------------------------------------------------ util

  private bad(
    code: string,
    subject: string,
    title: string,
    detail: string,
    severity: 'critica' | 'alta' | 'media' | 'baixa' = 'alta',
    evidence?: any,
  ): void {
    this.findings.violation({
      id: `${code}:${subject}`,
      kind: 'defect',
      severity,
      title: `[${code}] ${title}`,
      detail,
      scenario: this.scenario,
      seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
      atGameMs: this.safeGameTime(),
      evidence,
    });
  }

  private safeGameTime(): number | null {
    try {
      return this.world.gameTime();
    } catch {
      return null;
    }
  }

  private expect(code: string, ok: boolean, onFail: () => void): void {
    this.findings.checked(code);
    if (!ok) onFail();
  }

  private ctx(runId: string, label: string): RunCtx {
    let c = this.runs.get(runId);
    if (!c) {
      const truth = this.world.truth(runId);
      c = {
        runId,
        label,
        marker: truth.marker,
        patientZeroAssetId: truth.patientZeroAssetId,
        lastSeq: 0,
        lastEventGameMs: 0,
        ended: false,
        runEndedStatus: null,
        phase: new Map(),
        lastDeadline: new Map(),
        containedAt: new Map(),
        containedMethod: new Map(),
        scored: new Set(),
        encrypted: new Set(),
        eventsByAsset: new Map(),
        runningScore: 0,
        revisions: new Map(),
        prevScore: 0,
        seenPayloads: new Map(),
      };
      this.runs.set(runId, c);
    }
    return c;
  }

  /** Eventos de dominio ja processados de uma run (para sondas e relatorio). */
  eventHistory(runId: string, assetId: string) {
    return this.runs.get(runId)?.eventsByAsset.get(assetId) ?? [];
  }

  // ------------------------------------------------------------------ principal

  check(opts: CheckOptions): void {
    const db = this.world.handle.db;
    const gt = this.world.gameTime();
    const matchStatus = this.world.matchStatus();

    // Tempo de jogo: monotonico e congelado enquanto pausado.
    this.expect('INV_TIME_MONOTONIC', gt >= this.prevGameTime, () =>
      this.bad(
        'INV_TIME_MONOTONIC',
        'match',
        'O tempo de jogo andou para tras',
        `${this.prevGameTime} -> ${gt}`,
        'critica',
      ),
    );
    if (matchStatus === 'PAUSED' && this.prevMatchStatus === 'PAUSED') {
      this.expect('INV_TIME_FROZEN_WHEN_PAUSED', gt === this.prevGameTime, () =>
        this.bad(
          'INV_TIME_FROZEN_WHEN_PAUSED',
          'match',
          'O tempo de jogo avancou com a partida pausada',
          `${this.prevGameTime} -> ${gt}`,
          'critica',
        ),
      );
    }
    this.prevGameTime = gt;
    this.prevMatchStatus = matchStatus;

    if (this.world.advanceErrors.length > 0) {
      for (const err of this.world.advanceErrors.splice(0)) {
        this.bad(
          'INV_SCHEDULER_NO_EXCEPTION',
          err.message.slice(0, 80),
          'advanceRun lancou excecao (o scheduler de producao a engoliria)',
          err.message,
          'critica',
        );
      }
    }
    this.findings.checked('INV_SCHEDULER_NO_EXCEPTION');

    const runs = db
      .prepare(
        'SELECT id, status, score, ended_at_game_ms, last_sequence FROM match_teams WHERE match_id = ?',
      )
      .all(this.world.matchId) as {
      id: string;
      status: string;
      score: number;
      ended_at_game_ms: number | null;
      last_sequence: number;
    }[];

    for (const run of runs) {
      const label = run.id === this.world.teams.A.runId ? 'A' : 'B';
      this.checkRun(this.ctx(run.id, label), run, gt, matchStatus, opts);
    }

    this.scanLeaks();
  }

  // ------------------------------------------------------------------ por run

  private checkRun(
    c: RunCtx,
    run: {
      id: string;
      status: string;
      score: number;
      ended_at_game_ms: number | null;
      last_sequence: number;
    },
    gt: number,
    matchStatus: string,
    opts: CheckOptions,
  ): void {
    const db = this.world.handle.db;
    const subject = `${c.label}`;

    const assets = db
      .prepare(
        `SELECT a.id, a.run_id, a.inventory_code, a.role, a.condition, a.connectivity,
                a.alert_deadline_ms, a.revision,
                EXISTS(SELECT 1 FROM virtual_files f WHERE f.asset_id = a.id AND f.normalized_name = ?) AS has_marker,
                (SELECT MIN(f.created_at_game_ms) FROM virtual_files f
                  WHERE f.asset_id = a.id AND f.normalized_name = ?) AS marker_at,
                (SELECT COUNT(*) FROM virtual_files f WHERE f.asset_id = a.id) AS file_count,
                (SELECT COUNT(*) FROM firewall_rules r WHERE r.asset_id = a.id) AS rules
           FROM assets a WHERE a.run_id = ?`,
      )
      .all(c.marker, c.marker, c.runId) as AssetRow[];

    const sched = db
      .prepare('SELECT id, due_game_ms, kind, asset_id, status FROM scheduled_events WHERE run_id = ?')
      .all(c.runId) as SchedRow[];
    const pending = sched.filter((s) => s.status === 'PENDING');

    // ---- eventos novos (sequencia, ordem de estados, tempos) -------------
    const newEvents = db
      .prepare(
        `SELECT sequence, type, public_payload_json, game_time_ms
           FROM domain_events WHERE run_id = ? AND sequence > ? ORDER BY sequence`,
      )
      .all(c.runId, c.lastSeq) as {
      sequence: number;
      type: string;
      public_payload_json: string;
      game_time_ms: number;
    }[];
    const byId = new Map(assets.map((a) => [a.id, a]));
    for (const ev of newEvents) this.processEvent(c, ev, byId);

    this.expect('INV_SEQ_LAST_MATCHES', run.last_sequence === c.lastSeq, () =>
      this.bad(
        'INV_SEQ_LAST_MATCHES',
        subject,
        'match_teams.last_sequence diverge do ultimo domain_events.sequence',
        `${run.last_sequence} vs ${c.lastSeq}`,
      ),
    );

    // ---- pontuacao -------------------------------------------------------
    const scoreRows = db
      .prepare('SELECT asset_id, kind, points, dedup_key FROM score_events WHERE run_id = ?')
      .all(c.runId) as { asset_id: string | null; kind: string; points: number; dedup_key: string }[];
    const sum = scoreRows.reduce((acc, r) => acc + r.points, 0);
    this.expect('INV_SCORE_SUM', run.score === sum, () =>
      this.bad(
        'INV_SCORE_SUM',
        subject,
        'match_teams.score diverge da soma de score_events',
        `score=${run.score} soma=${sum}`,
        'critica',
      ),
    );
    this.expect('INV_SCORE_NONDECREASING', run.score >= c.prevScore, () =>
      this.bad(
        'INV_SCORE_NONDECREASING',
        subject,
        'A pontuacao da equipe diminuiu',
        `${c.prevScore} -> ${run.score}`,
        'critica',
      ),
    );
    c.prevScore = run.score;

    const contByAsset = new Map<string, number>();
    for (const r of scoreRows) {
      if (r.kind === 'FIREWALL_CONTAINMENT' || r.kind === 'NIC_CONTAINMENT') {
        contByAsset.set(r.asset_id ?? '?', (contByAsset.get(r.asset_id ?? '?') ?? 0) + 1);
      }
    }
    this.expect(
      'INV_SCORE_CONTAINMENT_ONCE',
      [...contByAsset.values()].every((n) => n <= 1),
      () =>
        this.bad(
          'INV_SCORE_CONTAINMENT_ONCE',
          subject,
          'Contencao pontuou mais de uma vez no mesmo ativo',
          JSON.stringify([...contByAsset.entries()]),
          'critica',
        ),
    );
    for (const kind of ['PROTECTION_WIN', 'DIAGNOSIS_CORRECT']) {
      const n = scoreRows.filter((r) => r.kind === kind).length;
      this.expect(`INV_SCORE_${kind}_ONCE`, n <= 1, () =>
        this.bad(
          `INV_SCORE_${kind}_ONCE`,
          subject,
          `${kind} pontuou mais de uma vez`,
          `${n} ocorrencias`,
          'critica',
        ),
      );
    }

    // ---- ativos ----------------------------------------------------------
    const active = run.status === 'ACTIVE';
    for (const a of assets) {
      const tag = `${subject}/${a.inventory_code}`;
      const isIt = a.role === 'SECURITY_CONSOLE' || a.role === 'SIEM_CONSOLE';

      const prevRev = c.revisions.get(a.id) ?? 0;
      this.expect('INV_ASSET_REVISION_MONOTONIC', a.revision >= prevRev, () =>
        this.bad(
          'INV_ASSET_REVISION_MONOTONIC',
          tag,
          'A revisao do ativo diminuiu',
          `${prevRev} -> ${a.revision}`,
        ),
      );
      c.revisions.set(a.id, a.revision);

      this.expect('INV_ASSET_DEADLINE_ONLY_IN_ALERT', (a.condition === 'ALERT') === (a.alert_deadline_ms !== null), () =>
        this.bad(
          'INV_ASSET_DEADLINE_ONLY_IN_ALERT',
          tag,
          'alert_deadline_ms inconsistente com a condicao do ativo',
          `condicao=${a.condition} prazo=${a.alert_deadline_ms}`,
        ),
      );

      if (a.condition === 'ALERT' && active) {
        const live = pending.filter(
          (s) => s.kind === 'ENCRYPT_DEADLINE' && s.asset_id === a.id && s.due_game_ms === a.alert_deadline_ms,
        );
        this.expect('INV_ALERT_HAS_ENCRYPT_DEADLINE', live.length >= 1, () =>
          this.bad(
            'INV_ALERT_HAS_ENCRYPT_DEADLINE',
            tag,
            'Ativo em ALERT sem ENCRYPT_DEADLINE pendente no prazo correto',
            `prazo=${a.alert_deadline_ms}`,
            'critica',
          ),
        );
      }

      if (a.connectivity !== 'CONNECTED') {
        this.expect('INV_CONTAINED_IS_NORMAL', a.condition === 'NORMAL', () =>
          this.bad(
            'INV_CONTAINED_IS_NORMAL',
            tag,
            'Ativo contido (firewall/NIC) nao esta NORMAL',
            `conectividade=${a.connectivity} condicao=${a.condition}`,
            'critica',
          ),
        );
        if (active) {
          const expiry = pending.some((s) => s.kind === 'CONTAINMENT_EXPIRE' && s.asset_id === a.id);
          this.expect('INV_CONTAINED_HAS_EXPIRY_OR_MARKER', a.has_marker === 1 || expiry, () =>
            this.bad(
              'INV_CONTAINED_HAS_EXPIRY_OR_MARKER',
              tag,
              'Ativo contido sem expiracao pendente e sem marcador (ficaria isolado para sempre)',
              `conectividade=${a.connectivity}`,
            ),
          );
        }
      }

      this.expect(
        'INV_FIREWALL_RULE_MATCHES_ISOLATION',
        (a.rules > 0) === (a.connectivity === 'ISOLATED_FW'),
        () =>
          this.bad(
            'INV_FIREWALL_RULE_MATCHES_ISOLATION',
            tag,
            'firewall_rules diverge da conectividade ISOLATED_FW',
            `regras=${a.rules} conectividade=${a.connectivity}`,
          ),
      );

      if (isIt || a.id === c.patientZeroAssetId) {
        this.expect(
          'INV_UNTARGETABLE_UNTOUCHED',
          a.condition === 'NORMAL' && a.connectivity === 'CONNECTED',
          () =>
            this.bad(
              'INV_UNTARGETABLE_UNTOUCHED',
              tag,
              isIt
                ? 'Console de TI foi atacado ou isolado'
                : 'Paciente zero foi atacado ou isolado',
              `condicao=${a.condition} conectividade=${a.connectivity}`,
              'critica',
            ),
        );
      }

      this.expect('INV_FILE_LIMIT', a.file_count <= 50, () =>
        this.bad('INV_FILE_LIMIT', tag, 'Ativo com mais de 50 arquivos', `${a.file_count}`),
      );

      // Host com o marcador nunca e (re)atacado depois de te-lo recebido.
      if (a.has_marker === 1 && a.marker_at !== null) {
        const history = c.eventsByAsset.get(a.id) ?? [];
        const late = history.filter((e) => e.type === 'ASSET_ALERT_STARTED' && e.gameTimeMs > a.marker_at!);
        this.expect('INV_MARKED_HOST_NEVER_ATTACKED', late.length === 0, () =>
          this.bad(
            'INV_MARKED_HOST_NEVER_ATTACKED',
            tag,
            'Host com o marcador foi atacado depois de receber a protecao',
            `marcador em ${a.marker_at}, alertas depois: ${JSON.stringify(late)}`,
            'critica',
          ),
        );
        // ... e nao perde a conectividade apos o marcador (a protecao e permanente).
        const removed = history.filter(
          (e) => e.type === 'ASSET_PROTECTION_REMOVED' && e.gameTimeMs > a.marker_at!,
        );
        this.expect('INV_MARKED_HOST_KEEPS_CONFIG', removed.length === 0, () =>
          this.bad(
            'INV_MARKED_HOST_KEEPS_CONFIG',
            tag,
            'Isolamento de host com marcador foi removido',
            JSON.stringify(removed),
          ),
        );
      }
    }

    // ---- nada vencido apos um tick + ponto fixo da persistencia ----------
    if (opts.afterTick && active && matchStatus === 'RUNNING') {
      // Reidrata o que esta no banco e avanca ao MESMO instante: se o scheduler
      // ja fez seu trabalho e persistiu tudo, nada deve mudar.
      const state = new RunRepository(this.world.handle).loadState(c.runId);
      const outcome = advanceTime(state, gt);
      const realWork = outcome.events.length > 0 || outcome.newScheduled.length > 0;

      this.expect('INV_NOTHING_OVERDUE_AFTER_TICK', !realWork, () =>
        this.bad(
          'INV_NOTHING_OVERDUE_AFTER_TICK',
          subject,
          'Apos o tick ainda ha trabalho vencido que gera eventos (scheduler nao processou)',
          JSON.stringify(outcome.events.slice(0, 3)),
          'critica',
        ),
      );

      if (!realWork) {
        // Transicoes "silenciosas": mudam o estado em memoria mas, sem evento de
        // dominio, `advanceRun` retorna cedo e NAO persiste.
        const before = new Map(state.assets.map((x) => [x.assetId, x]));
        const drift = outcome.state.assets.filter((x) => {
          const old = before.get(x.assetId);
          return (
            !!old &&
            (old.revision !== x.revision ||
              old.condition !== x.condition ||
              old.connectivity !== x.connectivity)
          );
        });
        this.expect('INV_ASSET_STATE_PERSISTED', drift.length === 0, () =>
          this.bad(
            'INV_ASSET_STATE_PERSISTED',
            subject,
            'O motor altera o ativo (revisao/condicao) em memoria sem persistir: o valor visto pelos jogadores fica atras do que o motor usa',
            JSON.stringify(
              drift.map((x) => ({
                ativo: x.inventoryCode,
                revisaoBanco: before.get(x.assetId)!.revision,
                revisaoMotor: x.revision,
              })),
            ),
            'media',
          ),
        );

        const oldStatus = new Map(state.scheduled.map((e) => [e.id, e.status]));
        const lagging = outcome.state.scheduled.filter((e) => oldStatus.get(e.id) !== e.status);
        this.expect('INV_SCHEDULED_STATUS_PERSISTED', lagging.length === 0, () =>
          this.bad(
            'INV_SCHEDULED_STATUS_PERSISTED',
            subject,
            'Eventos agendados vencidos e ja resolvidos pelo motor continuam PENDING no banco (reprocessados a cada tick)',
            JSON.stringify(
              lagging.slice(0, 3).map((e) => ({ kind: e.kind, due: e.dueGameMs, agora: e.status })),
            ),
            'media',
          ),
        );
      }
    }

    // ---- terminal --------------------------------------------------------
    if (!active) {
      this.expect('INV_ENDED_NO_PENDING', pending.length === 0, () =>
        this.bad(
          'INV_ENDED_NO_PENDING',
          subject,
          'Rodada encerrada ainda tem eventos agendados pendentes',
          JSON.stringify(pending.slice(0, 3)),
        ),
      );
      this.expect('INV_ENDED_HAS_TIMESTAMP', run.ended_at_game_ms !== null && run.ended_at_game_ms <= gt, () =>
        this.bad(
          'INV_ENDED_HAS_TIMESTAMP',
          subject,
          'Rodada encerrada sem ended_at_game_ms valido',
          `ended=${run.ended_at_game_ms} gt=${gt}`,
        ),
      );
      this.expect('INV_RUN_ENDED_EVENT_MATCHES', c.runEndedStatus === run.status, () =>
        this.bad(
          'INV_RUN_ENDED_EVENT_MATCHES',
          subject,
          'Status da run diverge do evento RUN_ENDED',
          `run=${run.status} evento=${c.runEndedStatus}`,
          'critica',
        ),
      );
      this.checkTerminalReason(c, run, assets, scoreRows);
    }

    // ---- SIEM: o registro de criptografia nasce com a criptografia ------
    const renameLogs = db
      .prepare(
        "SELECT asset_id AS assetId, available_at_game_ms AS at FROM simulated_logs WHERE run_id = ? AND event_type = 'MASS_FILE_RENAME'",
      )
      .all(c.runId) as { assetId: string; at: number }[];
    this.expect('INV_ENCRYPTION_LOG_COUNT', renameLogs.length === c.encrypted.size, () =>
      this.bad(
        'INV_ENCRYPTION_LOG_COUNT',
        subject,
        'O SIEM tem registros de criptografia diferentes dos ativos criptografados (pre-gerados ou faltando)',
        `registros=${renameLogs.length} criptografados=${c.encrypted.size}`,
        'alta',
      ),
    );
    for (const log of renameLogs) {
      const history = c.eventsByAsset.get(log.assetId) ?? [];
      const enc = history.find((e) => e.type === 'ASSET_ENCRYPTED');
      this.expect('INV_ENCRYPTION_LOG_AT_EVENT', !!enc && enc.gameTimeMs === log.at, () =>
        this.bad(
          'INV_ENCRYPTION_LOG_AT_EVENT',
          `${subject}/${log.assetId}`,
          'Registro de criptografia no SIEM fora do instante real da criptografia',
          `registro=${log.at} criptografia=${enc?.gameTimeMs ?? 'inexistente'}`,
          'alta',
        ),
      );
    }

    // ---- diagnostico -----------------------------------------------------
    const attempts = db
      .prepare(
        'SELECT is_correct, submitted_at_game_ms FROM investigation_attempts WHERE run_id = ? ORDER BY submitted_at_game_ms, rowid',
      )
      .all(c.runId) as { is_correct: number; submitted_at_game_ms: number }[];
    this.expect('INV_DIAGNOSIS_MAX_ATTEMPTS', attempts.length <= 3, () =>
      this.bad(
        'INV_DIAGNOSIS_MAX_ATTEMPTS',
        subject,
        'Mais de 3 tentativas de diagnostico registradas',
        `${attempts.length}`,
        'critica',
      ),
    );
    for (let i = 1; i < attempts.length; i += 1) {
      const prev = attempts[i - 1]!;
      const cur = attempts[i]!;
      if (prev.is_correct === 1) continue;
      this.expect(
        'INV_DIAGNOSIS_COOLDOWN',
        cur.submitted_at_game_ms - prev.submitted_at_game_ms >= 60_000,
        () =>
          this.bad(
            'INV_DIAGNOSIS_COOLDOWN',
            `${subject}#${i}`,
            'Tentativas de diagnostico a menos de 60 s de jogo uma da outra',
            `${prev.submitted_at_game_ms} -> ${cur.submitted_at_game_ms}`,
          ),
      );
    }
  }

  private checkTerminalReason(
    c: RunCtx,
    run: { status: string; ended_at_game_ms: number | null },
    assets: AssetRow[],
    scoreRows: { kind: string }[],
  ): void {
    const subject = c.label;
    if (run.status === 'LOST_ERP') {
      const erp = assets.find((a) => a.role === 'ERP');
      this.expect('INV_TERMINAL_LOST_ERP_REASON', erp?.condition === 'ENCRYPTED', () =>
        this.bad(
          'INV_TERMINAL_LOST_ERP_REASON',
          subject,
          'LOST_ERP sem o ERP criptografado',
          `erp=${erp?.condition}`,
          'critica',
        ),
      );
    }
    if (run.status === 'TIMEOUT') {
      this.expect('INV_TERMINAL_TIMEOUT_AT_DURATION', run.ended_at_game_ms === this.cadence.roundDurationMs, () =>
        this.bad(
          'INV_TERMINAL_TIMEOUT_AT_DURATION',
          subject,
          'TIMEOUT fora de roundDurationMs',
          `ended=${run.ended_at_game_ms} duracao=${this.cadence.roundDurationMs}`,
          'critica',
        ),
      );
    }
    if (run.status === 'WON_PROTECTION') {
      const survivors = assets.filter(
        (a) => (a.role === 'BUSINESS_PC' || a.role === 'ERP') && a.condition !== 'ENCRYPTED',
      );
      const allMarked = survivors.every((a) => a.has_marker === 1);
      const solved = this.world.handle.db
        .prepare('SELECT 1 AS ok FROM investigation_attempts WHERE run_id = ? AND is_correct = 1')
        .get(c.runId);
      const teamMarker = this.world.handle.db
        .prepare(
          "SELECT 1 AS ok FROM virtual_files WHERE run_id = ? AND normalized_name = ? AND origin = 'PLAYER_CREATED'",
        )
        .get(c.runId, c.marker);
      this.expect(
        'INV_TERMINAL_WIN_REQUIREMENTS',
        allMarked && !!solved && !!teamMarker,
        () =>
          this.bad(
            'INV_TERMINAL_WIN_REQUIREMENTS',
            subject,
            'WON_PROTECTION sem cumprir os requisitos (marcador em todos os sobreviventes + marcador da equipe + diagnostico)',
            `todosMarcados=${allMarked} diagnostico=${!!solved} marcadorDaEquipe=${!!teamMarker}`,
            'critica',
          ),
      );
      this.expect(
        'INV_TERMINAL_WIN_HAS_SCORES',
        scoreRows.some((r) => r.kind === 'PROTECTION_WIN') &&
          scoreRows.some((r) => r.kind === 'DIAGNOSIS_CORRECT'),
        () =>
          this.bad(
            'INV_TERMINAL_WIN_HAS_SCORES',
            subject,
            'Vitoria sem os 500 + 500 pontos registrados',
            JSON.stringify(scoreRows),
          ),
      );
    }
  }

  // ------------------------------------------------------------------ eventos

  private processEvent(
    c: RunCtx,
    ev: { sequence: number; type: string; public_payload_json: string; game_time_ms: number },
    assets: Map<string, AssetRow>,
  ): void {
    const subject = c.label;
    const payload = JSON.parse(ev.public_payload_json);

    this.expect('INV_SEQ_GAPLESS', ev.sequence === c.lastSeq + 1, () =>
      this.bad(
        'INV_SEQ_GAPLESS',
        subject,
        'Sequencia de eventos com buraco ou repeticao',
        `esperado ${c.lastSeq + 1}, veio ${ev.sequence}`,
        'critica',
      ),
    );
    c.lastSeq = ev.sequence;
    c.seenPayloads.set(ev.sequence, ev.public_payload_json);

    this.expect('INV_EVENT_TIME_NONDECREASING', ev.game_time_ms >= c.lastEventGameMs, () =>
      this.bad(
        'INV_EVENT_TIME_NONDECREASING',
        subject,
        'Eventos com tempo de jogo fora de ordem',
        `${c.lastEventGameMs} -> ${ev.game_time_ms} (${ev.type} #${ev.sequence})`,
      ),
    );
    c.lastEventGameMs = Math.max(c.lastEventGameMs, ev.game_time_ms);

    this.expect('INV_NO_EVENT_AFTER_RUN_ENDED', !c.ended, () =>
      this.bad(
        'INV_NO_EVENT_AFTER_RUN_ENDED',
        subject,
        `Evento ${ev.type} publicado depois de RUN_ENDED`,
        `#${ev.sequence} em ${ev.game_time_ms} (mesma causa de K2: comandos de investigacao nao checam o fim da rodada)`,
        'media',
        payload,
      ),
    );

    const assetId: string | undefined = payload.assetId;
    if (assetId) {
      const list = c.eventsByAsset.get(assetId) ?? [];
      list.push({ type: ev.type, gameTimeMs: ev.game_time_ms });
      c.eventsByAsset.set(assetId, list);
    }
    const phase = assetId ? (c.phase.get(assetId) ?? 'NORMAL') : 'NORMAL';
    const code = (a: AssetRow | undefined): string => `${subject}/${a?.inventory_code ?? assetId}`;
    const asset = assetId ? assets.get(assetId) : undefined;

    switch (ev.type) {
      case 'ASSET_ALERT_STARTED': {
        this.expect('INV_PHASE_ALERT_FROM_NORMAL', phase === 'NORMAL', () =>
          this.bad(
            'INV_PHASE_ALERT_FROM_NORMAL',
            code(asset),
            `Alerta iniciado com o ativo em ${phase}`,
            `#${ev.sequence}`,
            'critica',
          ),
        );
        const isErp = asset?.role === 'ERP';
        const window = isErp ? this.cadence.erpWindowMs : this.cadence.containmentWindowMs;
        this.expect('INV_ALERT_DEADLINE_WINDOW', payload.deadlineGameMs === ev.game_time_ms + window, () =>
          this.bad(
            'INV_ALERT_DEADLINE_WINDOW',
            code(asset),
            'Prazo do alerta diferente de inicio + janela',
            `inicio=${ev.game_time_ms} prazo=${payload.deadlineGameMs} janela=${window}`,
          ),
        );
        this.expect(
          'INV_ALERT_TARGETABLE',
          !!asset &&
            asset.id !== c.patientZeroAssetId &&
            asset.role !== 'SECURITY_CONSOLE' &&
            asset.role !== 'SIEM_CONSOLE',
          () =>
            this.bad(
              'INV_ALERT_TARGETABLE',
              code(asset),
              'Alerta em ativo que nunca deveria ser alvo (paciente zero ou console de TI)',
              `#${ev.sequence}`,
              'critica',
            ),
        );
        if (isErp) {
          const pcs = [...assets.values()].filter(
            (a) => a.role === 'BUSINESS_PC' && a.id !== c.patientZeroAssetId,
          );
          const allLost = pcs.every((p) => c.encrypted.has(p.id));
          this.expect('INV_ERP_ALERT_ONLY_AFTER_ALL_PCS_LOST', allLost, () =>
            this.bad(
              'INV_ERP_ALERT_ONLY_AFTER_ALL_PCS_LOST',
              subject,
              'Alerta do ERP antes de os 9 PCs vulneraveis estarem criptografados',
              `criptografados=${pcs.filter((p) => c.encrypted.has(p.id)).length}/9`,
              'critica',
            ),
          );
        }
        if (assetId) {
          c.phase.set(assetId, 'ALERT');
          c.lastDeadline.set(assetId, payload.deadlineGameMs);
        }
        break;
      }
      case 'ASSET_ISOLATED': {
        this.expect('INV_PHASE_ISOLATE_FROM_ALERT', phase === 'ALERT', () =>
          this.bad(
            'INV_PHASE_ISOLATE_FROM_ALERT',
            code(asset),
            `Isolamento com o ativo em ${phase}`,
            `#${ev.sequence}`,
            'critica',
          ),
        );
        const deadline = assetId ? c.lastDeadline.get(assetId) : undefined;
        this.expect('INV_ISOLATE_BEFORE_DEADLINE', deadline === undefined || ev.game_time_ms < deadline, () =>
          this.bad(
            'INV_ISOLATE_BEFORE_DEADLINE',
            code(asset),
            'Isolamento aceito no prazo ou depois dele',
            `tempo=${ev.game_time_ms} prazo=${deadline}`,
            'critica',
          ),
        );
        const first = assetId ? !c.scored.has(assetId) : false;
        const expected = first ? (payload.method === 'FIREWALL' ? 10 : 5) : 0;
        this.expect('INV_ISOLATE_POINTS', payload.pointsAwarded === expected, () =>
          this.bad(
            'INV_ISOLATE_POINTS',
            code(asset),
            'Pontos do isolamento incorretos',
            `metodo=${payload.method} primeiro=${first} pontos=${payload.pointsAwarded} esperado=${expected}`,
            'critica',
          ),
        );
        if (assetId) {
          c.scored.add(assetId);
          c.phase.set(assetId, 'CONTAINED');
          c.containedAt.set(assetId, ev.game_time_ms);
          c.containedMethod.set(assetId, payload.method);
        }
        break;
      }
      case 'ASSET_PROTECTION_REMOVED': {
        this.expect('INV_PHASE_REMOVE_FROM_CONTAINED', phase === 'CONTAINED', () =>
          this.bad(
            'INV_PHASE_REMOVE_FROM_CONTAINED',
            code(asset),
            `Protecao removida com o ativo em ${phase}`,
            `#${ev.sequence}`,
            'critica',
          ),
        );
        const method = assetId ? c.containedMethod.get(assetId) : undefined;
        this.expect('INV_REMOVED_METHOD_MATCHES', method === payload.method, () =>
          this.bad(
            'INV_REMOVED_METHOD_MATCHES',
            code(asset),
            'Metodo da protecao removida diferente do usado para conter',
            `contido=${method} removido=${payload.method}`,
          ),
        );
        const at = assetId ? c.containedAt.get(assetId) : undefined;
        if (at !== undefined && this.cadence.containmentTtlMaxMs > 0) {
          const ttl = ev.game_time_ms - at;
          this.expect(
            'INV_CONTAINMENT_TTL_IN_RANGE',
            ttl >= Math.min(this.cadence.containmentTtlMinMs, this.cadence.containmentTtlMaxMs) &&
              ttl <= this.cadence.containmentTtlMaxMs,
            () =>
              this.bad(
                'INV_CONTAINMENT_TTL_IN_RANGE',
                code(asset),
                'Duracao da contencao fora do intervalo configurado',
                `ttl=${ttl} intervalo=[${this.cadence.containmentTtlMinMs},${this.cadence.containmentTtlMaxMs}]`,
              ),
          );
        }
        if (assetId) c.phase.set(assetId, 'NORMAL');
        break;
      }
      case 'ASSET_ENCRYPTED': {
        this.expect('INV_PHASE_ENCRYPT_FROM_ALERT', phase === 'ALERT', () =>
          this.bad(
            'INV_PHASE_ENCRYPT_FROM_ALERT',
            code(asset),
            `Criptografia com o ativo em ${phase}`,
            `#${ev.sequence}`,
            'critica',
          ),
        );
        const deadline = assetId ? c.lastDeadline.get(assetId) : undefined;
        this.expect('INV_ENCRYPT_EXACTLY_AT_DEADLINE', deadline === ev.game_time_ms, () =>
          this.bad(
            'INV_ENCRYPT_EXACTLY_AT_DEADLINE',
            code(asset),
            'Criptografia fora do instante exato do prazo',
            `tempo=${ev.game_time_ms} prazo=${deadline}`,
            'critica',
          ),
        );
        if (assetId) {
          c.phase.set(assetId, 'ENCRYPTED');
          c.encrypted.add(assetId);
        }
        break;
      }
      case 'SCORE_CHANGED': {
        c.runningScore += payload.delta;
        this.expect('INV_SCORE_EVENT_RUNNING_TOTAL', payload.newScore === c.runningScore, () =>
          this.bad(
            'INV_SCORE_EVENT_RUNNING_TOTAL',
            subject,
            'SCORE_CHANGED.newScore diverge do total acumulado dos deltas',
            `newScore=${payload.newScore} acumulado=${c.runningScore}`,
          ),
        );
        break;
      }
      case 'RUN_ENDED': {
        this.expect('INV_RUN_ENDED_ONCE', c.runEndedStatus === null, () =>
          this.bad('INV_RUN_ENDED_ONCE', subject, 'RUN_ENDED publicado mais de uma vez', `#${ev.sequence}`),
        );
        c.runEndedStatus = payload.status;
        c.ended = true;
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ vazamento

  /**
   * Varre o que os JOGADORES receberam (HTTP + WebSocket) em busca de campos
   * proibidos e dos valores das seeds. O gabarito do debriefing (so apos o
   * portao abrir) e o rascunho livre do jogador ficam de fora.
   */
  scanLeaks(): void {
    const forbidden = new Set<string>(FORBIDDEN_PLAYER_FIELDS);
    const seeds = [this.world.seeds.A, this.world.seeds.B].filter(Boolean);
    const isPlayer = (who: string): boolean => /^[AB]\d+$/.test(who);

    const walk = (value: any, path: string, onHit: (hit: string) => void): void => {
      if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`, onHit));
      } else if (value && typeof value === 'object') {
        for (const [key, v] of Object.entries(value)) {
          if (key === 'draft') continue; // texto livre escrito pelo proprio jogador
          if (forbidden.has(key)) onHit(`${path}.${key}`);
          walk(v, `${path}.${key}`, onHit);
        }
      }
    };

    const entries = this.world.transcript;
    for (; this.leakCursor < entries.length; this.leakCursor += 1) {
      const e = entries[this.leakCursor]!;
      if (!isPlayer(e.who)) continue;
      if (e.url.includes('/results')) continue; // gabarito legitimo depois do portao
      this.findings.checked('INV_LEAK_HTTP');
      let json: any = null;
      try {
        json = e.body ? JSON.parse(e.body) : null;
      } catch {
        json = null;
      }
      walk(json, e.url, (hit) =>
        this.bad(
          'INV_LEAK_HTTP',
          `${hit}`,
          'Campo proibido em resposta HTTP entregue a jogador',
          `${e.who} ${e.method} ${e.url} -> ${hit}`,
          'critica',
        ),
      );
      for (const seed of seeds) {
        if (e.body.includes(seed)) {
          this.bad(
            'INV_LEAK_SEED',
            e.url,
            'A seed privada apareceu em resposta HTTP a jogador',
            `${e.who} ${e.method} ${e.url}`,
            'critica',
          );
        }
      }
    }

    for (const team of [this.world.teams.A, this.world.teams.B]) {
      for (const player of team.players) {
        const from = this.frameCursor.get(player.label) ?? 0;
        for (let i = from; i < player.frames.length; i += 1) {
          const frame = player.frames[i]!;
          this.findings.checked('INV_LEAK_WS');
          walk(frame.data, `ws:${player.label}`, (hit) =>
            this.bad(
              'INV_LEAK_WS',
              hit,
              'Campo proibido em quadro de WebSocket',
              `${player.label}: ${hit}`,
              'critica',
            ),
          );
          const text = JSON.stringify(frame.data);
          for (const seed of seeds) {
            if (text.includes(seed)) {
              this.bad('INV_LEAK_SEED', `ws:${player.label}`, 'A seed apareceu em quadro de WebSocket', player.label, 'critica');
            }
          }
          // Quadro de erro apenas ecoa o runId que o PROPRIO cliente pediu.
          const runId = frame.data?.error ? undefined : frame.data?.runId;
          if (runId && runId !== team.runId) {
            this.bad(
              'INV_WS_TEAM_ISOLATION',
              `${player.label}`,
              'Quadro de outra equipe entregue ao jogador',
              `${player.label} recebeu runId ${runId}`,
              'critica',
            );
          }
          this.findings.checked('INV_WS_TEAM_ISOLATION');
        }
        this.frameCursor.set(player.label, player.frames.length);
      }
    }
  }

  // ------------------------------------------------------------------ WebSocket

  /**
   * Paridade WS x banco: um cliente com o socket aberto deve ter recebido
   * exatamente os eventos persistidos a partir do cursor da sua assinatura.
   */
  checkWsParity(client: Client, runId: string, subscribedAfter: number): void {
    if (!client.wsOpen || client.resnapshotRequired) return;
    const rows = this.world.handle.db
      .prepare('SELECT sequence, public_payload_json FROM domain_events WHERE run_id = ? AND sequence > ? ORDER BY sequence')
      .all(runId, subscribedAfter) as { sequence: number; public_payload_json: string }[];
    const got = new Map<number, WsEvent>(client.events.map((e) => [e.sequence, e]));
    const missing = rows.filter((r) => !got.has(r.sequence)).map((r) => r.sequence);
    const extra = [...got.keys()].filter((s) => s > subscribedAfter && !rows.some((r) => r.sequence === s));
    this.expect('INV_WS_PARITY_COMPLETE', missing.length === 0 && extra.length === 0, () =>
      this.bad(
        'INV_WS_PARITY_COMPLETE',
        client.label,
        'Eventos recebidos por WebSocket diferem dos persistidos',
        `faltando=${JSON.stringify(missing.slice(0, 10))} extras=${JSON.stringify(extra.slice(0, 10))}`,
        'alta',
      ),
    );
    const mismatched = rows.filter((r) => {
      const ev = got.get(r.sequence);
      return ev && JSON.stringify(ev.payload) !== JSON.stringify(JSON.parse(r.public_payload_json));
    });
    this.expect('INV_WS_PAYLOAD_EQUALS_DB', mismatched.length === 0, () =>
      this.bad(
        'INV_WS_PAYLOAD_EQUALS_DB',
        client.label,
        'Payload do WebSocket diferente do persistido',
        JSON.stringify(mismatched.slice(0, 2)),
      ),
    );
  }
}
