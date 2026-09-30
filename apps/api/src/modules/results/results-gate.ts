/**
 * T092 — Portao de publicacao de resultados (FR-015, FR-055).
 *
 * Resultados definitivos e debriefing (que REVELAM o gabarito) so podem ser
 * publicados quando TODAS as equipes da sessao atingiram um resultado terminal
 * ou o tempo comum expirou. Uma equipe que terminou muito antes das demais nao
 * antecipa nada — nem o gabarito da PROPRIA rodada (edge case do spec.md).
 *
 * GUARDRAIL (regra nao-negociavel 2): a decisao e derivada EXCLUSIVAMENTE do
 * estado persistido no servidor (`matches.status`, `match_teams.status` e o
 * relogio autoritativo da sessao). Nao existe parametro, header, corpo ou
 * qualquer sinalizacao do cliente capaz de influenciar `evaluate`.
 */
import type { MatchStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError, notFound } from '../identity/auth-middleware.js';
import { ClockService } from '../matches/clock-service.js';
import { RunRepository } from '../matches/run-repository.js';

/** Motivo da decisao do portao — util para diagnostico e para a UI. */
export type GateReason =
  | 'ALL_RUNS_TERMINAL'
  | 'COMMON_TIME_EXPIRED'
  | 'RUNS_STILL_ACTIVE'
  | 'MATCH_CANCELLED'
  | 'MATCH_NOT_STARTED';

export interface GateDecision {
  matchId: string;
  matchStatus: MatchStatus;
  /** True somente quando o gabarito PODE ser publicado. */
  published: boolean;
  reason: GateReason;
  /** Quantas rodadas ainda estao ACTIVE (0 quando o portao abre). */
  pendingRunCount: number;
}

/** Erro devolvido quando alguem tenta ler resultados com o portao fechado. */
export function resultsNotPublished(): HttpError {
  // 403 (nao 404): a sessao existe e o usuario a enxerga; o que falta e a
  // condicao de encerramento global. A mensagem nao revela nada da rodada.
  return new HttpError(
    403,
    'RESULTS_NOT_PUBLISHED',
    'Os resultados desta sessao ficam indisponiveis ate o encerramento global.',
  );
}

export class ResultsGate {
  private readonly clock: ClockService;
  private readonly runs: RunRepository;

  constructor(private readonly handle: DatabaseHandle) {
    this.clock = new ClockService(handle);
    this.runs = new RunRepository(handle);
  }

  /**
   * Avalia o portao. Nunca lanca por estado de jogo: devolve a decisao. Lanca
   * apenas 404 quando a sessao nao existe.
   */
  evaluate(matchId: string): GateDecision {
    const match = this.handle.db
      .prepare('SELECT id, status FROM matches WHERE id = ?')
      .get(matchId) as { id: string; status: MatchStatus } | undefined;
    if (!match) throw notFound();

    const base = { matchId, matchStatus: match.status };

    // CANCELLED e terminal administrativo e fica FORA do ranking competitivo
    // (FR-009): nao ha resultado definitivo a publicar.
    if (match.status === 'CANCELLED') {
      return { ...base, published: false, reason: 'MATCH_CANCELLED', pendingRunCount: 0 };
    }

    if (match.status === 'DRAFT' || match.status === 'LOBBY') {
      return { ...base, published: false, reason: 'MATCH_NOT_STARTED', pendingRunCount: 0 };
    }

    const pending = (
      this.handle.db
        .prepare(
          "SELECT COUNT(*) AS pending FROM match_teams WHERE match_id = ? AND status = 'ACTIVE'",
        )
        .get(matchId) as { pending: number }
    ).pending;

    if (pending === 0) {
      return { ...base, published: true, reason: 'ALL_RUNS_TERMINAL', pendingRunCount: 0 };
    }

    // Segunda via de abertura: o tempo COMUM da sessao expirou. O scheduler
    // normalmente ja aplicou TIMEOUT as rodadas pendentes, mas o portao nao
    // depende disso para liberar — o tempo comum e por si condicao suficiente
    // (FR-015) e e lido do relogio autoritativo, nunca do cliente.
    if (match.status === 'FINISHED' || this.commonTimeExpired(matchId)) {
      return { ...base, published: true, reason: 'COMMON_TIME_EXPIRED', pendingRunCount: pending };
    }

    return { ...base, published: false, reason: 'RUNS_STILL_ACTIVE', pendingRunCount: pending };
  }

  /** Atalho booleano para uso nas rotas. */
  isPublished(matchId: string): boolean {
    return this.evaluate(matchId).published;
  }

  /** Lanca 403 quando o portao esta fechado. Usar antes de QUALQUER gabarito. */
  assertPublished(matchId: string): GateDecision {
    const decision = this.evaluate(matchId);
    if (!decision.published) throw resultsNotPublished();
    return decision;
  }

  /** True se o tempo de jogo da sessao passou da duracao configurada. */
  private commonTimeExpired(matchId: string): boolean {
    const { roundDurationMs } = this.runs.cadenceForMatch(matchId);
    return this.clock.gameTimeMs(matchId) >= roundDurationMs;
  }
}
