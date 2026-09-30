/**
 * T094 — Historico por equipe/sessao (FR-056).
 *
 * Uma linha por (equipe, sessao), com a MELHOR pontuacao daquela sessao, a
 * versao do cenario e os parametros de dificuldade usados.
 *
 * DECISAO DE DESIGN (FR-056, explicita): nao existe campo de total agregado,
 * media entre sessoes ou pontuacao acumulada. Rodadas distintas nao sao
 * diretamente somaveis nem comparaveis sem contexto — por isso cada linha
 * carrega o seu proprio contexto (cenario + dificuldade) e a agregacao para
 * alem disso e deliberadamente ausente da API.
 *
 * GUARDRAIL: `run_scenarios` NAO e consultado aqui. O historico e uma visao
 * comparativa entre equipes e sessoes; se carregasse gabarito, vazaria o de
 * sessoes de terceiros. Os unicos dados de cenario expostos sao a VERSAO
 * (`matches.scenario_version`) e a cadencia (`matches.config_json`), que sao
 * parametros de configuracao, nao solucao.
 */
import type { RunStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { DEFAULT_CADENCE, type RoundCadence } from '../../engine/state.js';
import { ResultsGate } from './results-gate.js';

export interface HistoryRow {
  matchId: string;
  matchTitle: string;
  matchStatus: string;
  teamId: string;
  teamName: string;
  runId: string;
  /** Melhor pontuacao da equipe NESTA sessao (uma rodada por sessao). */
  bestScore: number;
  status: RunStatus;
  endedAtGameMs: number | null;
  lostAssetsCount: number;
  scenarioVersion: string;
  rulesVersion: string;
  /** Parametros de dificuldade vigentes na sessao. */
  difficulty: RoundCadence;
  /** True quando os resultados definitivos daquela sessao ja foram publicados. */
  resultsPublished: boolean;
  createdAt: string;
}

interface RawHistoryRow {
  matchId: string;
  matchTitle: string;
  matchStatus: string;
  teamId: string;
  teamName: string;
  runId: string;
  bestScore: number;
  status: RunStatus;
  endedAtGameMs: number | null;
  lostAssetsCount: number;
  scenarioVersion: string;
  rulesVersion: string;
  configJson: string;
  createdAt: string;
}

const BASE_QUERY = `
  SELECT m.id                 AS matchId,
         m.title              AS matchTitle,
         m.status             AS matchStatus,
         mt.team_id           AS teamId,
         mt.team_name_snapshot AS teamName,
         mt.id                AS runId,
         mt.score             AS bestScore,
         mt.status            AS status,
         mt.ended_at_game_ms  AS endedAtGameMs,
         (SELECT COUNT(*) FROM assets a
           WHERE a.run_id = mt.id AND a.condition = 'ENCRYPTED'
             AND a.role IN ('BUSINESS_PC','ERP')) AS lostAssetsCount,
         m.scenario_version   AS scenarioVersion,
         m.rules_version      AS rulesVersion,
         m.config_json        AS configJson,
         mt.created_at        AS createdAt
    FROM match_teams mt
    JOIN matches m ON m.id = mt.match_id
`;

export class HistoryService {
  private readonly gate: ResultsGate;

  constructor(private readonly handle: DatabaseHandle) {
    this.gate = new ResultsGate(handle);
  }

  /** Historico de uma equipe ao longo das sessoes (mais recente primeiro). */
  forTeam(teamId: string): HistoryRow[] {
    return this.map(
      this.handle.db
        .prepare(`${BASE_QUERY} WHERE mt.team_id = ? ORDER BY mt.created_at DESC`)
        .all(teamId) as RawHistoryRow[],
    );
  }

  /** Historico das equipes de UMA sessao. */
  forMatch(matchId: string): HistoryRow[] {
    return this.map(
      this.handle.db
        .prepare(`${BASE_QUERY} WHERE m.id = ? ORDER BY mt.score DESC, mt.team_name_snapshot`)
        .all(matchId) as RawHistoryRow[],
    );
  }

  /** Historico completo (visao de facilitador/administrador). */
  all(limit = 200): HistoryRow[] {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 1000);
    return this.map(
      this.handle.db
        .prepare(`${BASE_QUERY} ORDER BY mt.created_at DESC LIMIT ?`)
        .all(safeLimit) as RawHistoryRow[],
    );
  }

  private map(rows: readonly RawHistoryRow[]): HistoryRow[] {
    // Cache por sessao: varias linhas compartilham a mesma decisao de portao.
    const gateCache = new Map<string, boolean>();

    return rows.map((r) => {
      let published = gateCache.get(r.matchId);
      if (published === undefined) {
        published = this.gate.evaluate(r.matchId).published;
        gateCache.set(r.matchId, published);
      }
      return {
        matchId: r.matchId,
        matchTitle: r.matchTitle,
        matchStatus: r.matchStatus,
        teamId: r.teamId,
        teamName: r.teamName,
        runId: r.runId,
        bestScore: r.bestScore,
        status: r.status,
        endedAtGameMs: r.endedAtGameMs,
        lostAssetsCount: r.lostAssetsCount,
        scenarioVersion: r.scenarioVersion,
        rulesVersion: r.rulesVersion,
        difficulty: parseDifficulty(r.configJson),
        resultsPublished: published,
        createdAt: r.createdAt,
      };
    });
  }
}

/** Cadencia da sessao com fallback nos defaults (mesmo padrao do repositorio). */
function parseDifficulty(configJson: string): RoundCadence {
  try {
    const parsed = JSON.parse(configJson) as Partial<RoundCadence>;
    return { ...DEFAULT_CADENCE, ...parsed };
  } catch {
    return { ...DEFAULT_CADENCE };
  }
}
