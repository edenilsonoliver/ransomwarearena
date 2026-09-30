/**
 * Camada de leitura de resultados e debriefing (apoio de T093).
 *
 * Monta dois DTOs distintos, com allowlist EXPLICITA de campos:
 *  - `LeaderboardView`: placar durante a sessao — nome, pontos, estado geral e
 *    ativos perdidos. Nunca gabarito, nunca detalhe de outra equipe (FR-055).
 *  - `ResultsView`: classificacao final + debriefing da PROPRIA rodada. Só e
 *    montavel com o portao de `ResultsGate` aberto (FR-015).
 *
 * GUARDRAIL (regras nao-negociaveis 3 e 4):
 *  - o debriefing revela o gabarito da PROPRIA rodada — intencional DEPOIS do
 *    encerramento global — e nunca o de outra equipe, mesmo que ambas tenham
 *    terminado;
 *  - a `seed` bruta, a `targetOrder` e o objeto `truth` NUNCA sao serializados:
 *    do gabarito saem apenas os campos pedagogicos nomeados um a um abaixo.
 *
 * GUARDRAIL (plan.md regra 1): nada aqui altera estado de jogo. E leitura pura
 * sobre `match_teams`, `assets`, `virtual_files`, `score_events`,
 * `scheduled_events`, `firewall_rules`, `investigation_attempts` e
 * `run_scenarios` — o motor determinista nao e tocado.
 */
import type { AttackVector, RunStatus, ScoreKind } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { assertNoForbiddenFields, notFound } from '../identity/auth-middleware.js';
import { ScoringProjection } from '../matches/scoring-projection.js';
import { RankingService, type RankedRun } from './ranking-service.js';
import { ResultsGate, type GateDecision } from './results-gate.js';

/** Linha do placar durante a sessao (allowlist fechada). */
export interface LeaderboardViewRow {
  runId: string;
  teamName: string;
  score: number;
  status: RunStatus;
  lostAssetsCount: number;
}

export interface LeaderboardView {
  matchId: string;
  allRunsFinished: boolean;
  /** True quando o debriefing ja pode ser buscado em `/matches/:id/results`. */
  resultsPublished: boolean;
  rows: LeaderboardViewRow[];
}

/** Desfecho do servidor ERP na rodada — parte da linha do tempo. */
export type ErpOutcome = 'SURVIVED' | 'ENCRYPTED' | 'FINAL_ALERT_UNRESOLVED';

export interface DebriefingEvidence {
  logId: string;
  hostname: string;
  source: string;
  eventType: string;
  summary: string;
  timestampUtc: string;
}

export interface DebriefingFile {
  assetId: string;
  hostname: string;
  displayName: string;
  createdAtGameMs: number;
}

export interface DebriefingContainment {
  assetId: string;
  hostname: string;
  method: 'FIREWALL' | 'NIC';
  points: number;
}

export interface DebriefingLostAsset {
  assetId: string;
  hostname: string;
  role: string;
  fictionalUser: string;
}

export interface DebriefingView {
  runId: string;
  teamName: string;
  outcome: RunStatus;
  endedAtGameMs: number | null;
  finalScore: number;
  /** Gabarito pedagogico — publicado APENAS apos o encerramento global. */
  vector: AttackVector;
  patientZero: { assetId: string; hostname: string; fictionalUser: string };
  protectionMarker: string;
  /** Evidencias que a EQUIPE citou no diagnostico aceito (ou na ultima tentativa). */
  evidence: DebriefingEvidence[];
  diagnosis: {
    solved: boolean;
    attemptsUsed: number;
    justification: string | null;
    submittedVector: AttackVector | null;
    submittedPatientZeroAssetId: string | null;
  };
  protectionFilesCreated: DebriefingFile[];
  containments: DebriefingContainment[];
  lostAssets: DebriefingLostAsset[];
  erpOutcome: ErpOutcome;
  scoreBreakdown: { kind: ScoreKind; count: number; points: number }[];
}

export interface ResultsView {
  matchId: string;
  title: string;
  resultsPublished: boolean;
  gateReason: GateDecision['reason'];
  ranking: RankedRun[];
  /** Debriefing da PROPRIA rodada, ou null quando nenhuma run foi informada. */
  debriefing: DebriefingView | null;
}

/**
 * Campos que NUNCA saem, nem no debriefing pos-encerramento. `vector` e
 * `patientZeroAssetId` ficam FORA desta lista porque sao o gabarito pedagogico
 * que o debriefing existe para mostrar; `seed`, `targetOrder` e `truth` sao
 * estado interno do gerador e nao ensinam nada.
 */
const DEBRIEFING_FORBIDDEN_FIELDS: readonly string[] = [
  'seed',
  'targetOrder',
  'target_order_json',
  'truth',
  'truth_json',
  'appliedScoreKeys',
  'scheduledEvents',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'dedupKey',
  'dedup_key',
];

/** Tripwire proprio do debriefing (regra nao-negociavel 3). */
export function assertDebriefingSafe(value: unknown, path = '$.debriefing'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertDebriefingSafe(item, `${path}[${i}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (DEBRIEFING_FORBIDDEN_FIELDS.includes(key)) {
      throw new Error(`Vazamento de campo interno bloqueado no debriefing: ${path}.${key}`);
    }
    assertDebriefingSafe(child, `${path}.${key}`);
  }
}

export class ResultsService {
  private readonly gate: ResultsGate;
  private readonly ranking: RankingService;
  private readonly scoring: ScoringProjection;

  constructor(private readonly handle: DatabaseHandle) {
    this.gate = new ResultsGate(handle);
    this.ranking = new RankingService(handle);
    this.scoring = new ScoringProjection(handle);
  }

  /**
   * Placar durante a sessao. Nao passa pelo portao: e a unica leitura de
   * resultado permitida com a sessao em andamento, e por isso mesmo carrega
   * apenas os cinco campos de placar (FR-055).
   */
  buildLeaderboard(matchId: string): LeaderboardView {
    const decision = this.gate.evaluate(matchId);

    const rows: LeaderboardViewRow[] = (
      this.handle.db
        .prepare(
          `SELECT mt.id AS runId, mt.team_name_snapshot AS teamName, mt.score, mt.status,
                  (SELECT COUNT(*) FROM assets a
                    WHERE a.run_id = mt.id AND a.condition = 'ENCRYPTED'
                      AND a.role IN ('BUSINESS_PC','ERP')) AS lostAssetsCount
             FROM match_teams mt
            WHERE mt.match_id = ?
            ORDER BY mt.score DESC, mt.team_name_snapshot`,
        )
        .all(matchId) as {
        runId: string;
        teamName: string;
        score: number;
        status: RunStatus;
        lostAssetsCount: number;
      }[]
    ).map((r) => ({
      runId: r.runId,
      teamName: r.teamName,
      score: r.score,
      status: r.status,
      lostAssetsCount: r.lostAssetsCount,
    }));

    const view: LeaderboardView = {
      matchId,
      allRunsFinished: decision.pendingRunCount === 0 && decision.matchStatus !== 'DRAFT',
      resultsPublished: decision.published,
      rows,
    };
    assertNoForbiddenFields(view, 'leaderboard');
    return view;
  }

  /**
   * Resultado final. `runId` null devolve apenas a classificacao (visao de
   * facilitador ou de quem nao joga a sessao). Lanca 403 com o portao fechado.
   */
  buildResults(matchId: string, runId: string | null): ResultsView {
    const decision = this.gate.assertPublished(matchId);

    const match = this.handle.db
      .prepare('SELECT title FROM matches WHERE id = ?')
      .get(matchId) as { title: string } | undefined;
    if (!match) throw notFound();

    const view: ResultsView = {
      matchId,
      title: match.title,
      resultsPublished: true,
      gateReason: decision.reason,
      ranking: this.ranking.finalRanking(matchId),
      debriefing: runId === null ? null : this.buildDebriefing(matchId, runId),
    };

    // A classificacao (visivel a TODAS as equipes) passa pelo tripwire padrao.
    assertNoForbiddenFields({ ...view, debriefing: null }, 'results');
    // O debriefing revela `vector` e `patientZero` de proposito (FR-055, apos o
    // encerramento global), portanto nao pode passar pelo tripwire de jogador —
    // que proibe justamente esses nomes. Em troca, tem o seu proprio: os campos
    // que NUNCA podem sair, mesmo pos-encerramento.
    assertDebriefingSafe(view.debriefing);
    return view;
  }

  /**
   * Debriefing de UMA rodada. O `runId` precisa pertencer a sessao informada:
   * assim uma equipe nunca alcanca o debriefing de outra sessao por troca de id
   * na URL. O vinculo usuario-rodada e revalidado na rota, antes daqui.
   */
  buildDebriefing(matchId: string, runId: string): DebriefingView {
    const run = this.handle.db
      .prepare(
        `SELECT id AS runId, team_name_snapshot AS teamName, status, score,
                ended_at_game_ms AS endedAtGameMs
           FROM match_teams WHERE id = ? AND match_id = ?`,
      )
      .get(runId, matchId) as
      | {
          runId: string;
          teamName: string;
          status: RunStatus;
          score: number;
          endedAtGameMs: number | null;
        }
      | undefined;
    if (!run) throw notFound();

    const scenario = this.handle.db
      .prepare(
        `SELECT s.vector, s.patient_zero_asset_id AS pzId, s.truth_json AS truthJson,
                a.hostname AS pzHostname, a.fictional_user AS pzUser
           FROM run_scenarios s JOIN assets a ON a.id = s.patient_zero_asset_id
          WHERE s.run_id = ?`,
      )
      .get(runId) as
      | {
          vector: AttackVector;
          pzId: string;
          truthJson: string;
          pzHostname: string;
          pzUser: string;
        }
      | undefined;
    if (!scenario) throw notFound();

    // Do gabarito bruto sai APENAS o nome do marcador. `seed`, `targetOrder` e
    // o objeto inteiro ficam nesta funcao e nunca entram no DTO.
    const marker = (JSON.parse(scenario.truthJson) as { protectionMarker: string })
      .protectionMarker;

    return {
      runId: run.runId,
      teamName: run.teamName,
      outcome: run.status,
      endedAtGameMs: run.endedAtGameMs,
      finalScore: this.scoring.computeScore(runId),
      vector: scenario.vector,
      patientZero: {
        assetId: scenario.pzId,
        hostname: scenario.pzHostname,
        fictionalUser: scenario.pzUser,
      },
      protectionMarker: marker,
      evidence: this.evidenceOf(runId),
      diagnosis: this.diagnosisOf(runId),
      protectionFilesCreated: this.protectionFilesOf(runId, marker),
      containments: this.containmentsOf(runId),
      lostAssets: this.lostAssetsOf(runId),
      erpOutcome: this.erpOutcomeOf(runId),
      scoreBreakdown: this.scoring.breakdown(runId),
    };
  }

  /**
   * Evidencias que sustentam o diagnostico: as que a EQUIPE citou na tentativa
   * correta, ou na ultima tentativa se nao houve acerto. Deliberadamente NAO e
   * a lista de pistas "certas" do gerador — isso seria um gabarito paralelo de
   * investigacao, e o que o debriefing precisa mostrar e o raciocinio da equipe.
   */
  private evidenceOf(runId: string): DebriefingEvidence[] {
    const attempt = this.latestRelevantAttempt(runId);
    if (!attempt) return [];
    const ids = attempt.evidenceIds;
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => '?').join(',');
    const rows = this.handle.db
      .prepare(
        `SELECT l.id AS logId, a.hostname, l.source, l.event_type AS eventType,
                l.structured_json AS structuredJson, l.timestamp_utc AS timestampUtc
           FROM simulated_logs l JOIN assets a ON a.id = l.asset_id
          WHERE l.run_id = ? AND l.id IN (${placeholders})
          ORDER BY l.timestamp_utc ASC, l.id ASC`,
      )
      .all(runId, ...ids) as {
      logId: string;
      hostname: string;
      source: string;
      eventType: string;
      structuredJson: string;
      timestampUtc: string;
    }[];

    return rows.map((r) => ({
      logId: r.logId,
      hostname: r.hostname,
      source: r.source,
      eventType: r.eventType,
      summary: (JSON.parse(r.structuredJson) as { summary?: string }).summary ?? '',
      timestampUtc: r.timestampUtc,
    }));
  }

  private diagnosisOf(runId: string): DebriefingView['diagnosis'] {
    const attempts = this.handle.db
      .prepare('SELECT COUNT(*) AS n FROM investigation_attempts WHERE run_id = ?')
      .get(runId) as { n: number };
    const attempt = this.latestRelevantAttempt(runId);
    return {
      solved: attempt?.isCorrect ?? false,
      attemptsUsed: attempts.n,
      justification: attempt?.justification ?? null,
      submittedVector: attempt?.suspectedEntry ?? null,
      submittedPatientZeroAssetId: attempt?.suspectAssetId ?? null,
    };
  }

  /** Tentativa correta, ou a mais recente quando a equipe nao acertou. */
  private latestRelevantAttempt(runId: string): {
    isCorrect: boolean;
    evidenceIds: string[];
    justification: string | null;
    suspectedEntry: AttackVector | null;
    suspectAssetId: string | null;
  } | null {
    const row = this.handle.db
      .prepare(
        `SELECT submitted_json AS submittedJson, is_correct AS isCorrect
           FROM investigation_attempts
          WHERE run_id = ?
          ORDER BY is_correct DESC, submitted_at_game_ms DESC
          LIMIT 1`,
      )
      .get(runId) as { submittedJson: string; isCorrect: number } | undefined;
    if (!row) return null;

    const parsed = JSON.parse(row.submittedJson) as {
      evidenceIds?: string[];
      justification?: string;
      suspectedEntry?: AttackVector;
      suspectAssetId?: string;
    };
    return {
      isCorrect: row.isCorrect === 1,
      evidenceIds: parsed.evidenceIds ?? [],
      justification: parsed.justification ?? null,
      suspectedEntry: parsed.suspectedEntry ?? null,
      suspectAssetId: parsed.suspectAssetId ?? null,
    };
  }

  /** Arquivos de protecao VALIDOS criados pela equipe, por ativo. */
  private protectionFilesOf(runId: string, marker: string): DebriefingFile[] {
    return this.handle.db
      .prepare(
        `SELECT f.asset_id AS assetId, a.hostname, f.display_name AS displayName,
                f.created_at_game_ms AS createdAtGameMs
           FROM virtual_files f JOIN assets a ON a.id = f.asset_id
          WHERE f.run_id = ? AND f.normalized_name = ? AND f.origin = 'PLAYER_CREATED'
          ORDER BY f.created_at_game_ms ASC, a.hostname ASC`,
      )
      .all(runId, marker) as DebriefingFile[];
  }

  /** Contencoes que pontuaram, com o metodo usado (FR-024). */
  private containmentsOf(runId: string): DebriefingContainment[] {
    return (
      this.handle.db
        .prepare(
          `SELECT s.asset_id AS assetId, a.hostname, s.kind, s.points
             FROM score_events s JOIN assets a ON a.id = s.asset_id
            WHERE s.run_id = ? AND s.kind IN ('FIREWALL_CONTAINMENT','NIC_CONTAINMENT')
            ORDER BY s.created_at_game_ms ASC, a.hostname ASC`,
        )
        .all(runId) as { assetId: string; hostname: string; kind: ScoreKind; points: number }[]
    ).map((r) => ({
      assetId: r.assetId,
      hostname: r.hostname,
      method: r.kind === 'FIREWALL_CONTAINMENT' ? ('FIREWALL' as const) : ('NIC' as const),
      points: r.points,
    }));
  }

  /** Maquinas perdidas: ativos de negocio que terminaram criptografados. */
  private lostAssetsOf(runId: string): DebriefingLostAsset[] {
    return this.handle.db
      .prepare(
        `SELECT id AS assetId, hostname, role, fictional_user AS fictionalUser
           FROM assets
          WHERE run_id = ? AND condition = 'ENCRYPTED' AND role IN ('BUSINESS_PC','ERP')
          ORDER BY inventory_code`,
      )
      .all(runId) as DebriefingLostAsset[];
  }

  /** Desfecho do ERP: sobreviveu, foi criptografado, ou ficou em alerta final. */
  private erpOutcomeOf(runId: string): ErpOutcome {
    const erp = this.handle.db
      .prepare("SELECT condition FROM assets WHERE run_id = ? AND role = 'ERP'")
      .get(runId) as { condition: string } | undefined;
    if (erp?.condition === 'ENCRYPTED') return 'ENCRYPTED';
    if (erp?.condition === 'ALERT') return 'FINAL_ALERT_UNRESOLVED';
    return 'SURVIVED';
  }
}
