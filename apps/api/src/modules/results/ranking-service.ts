/**
 * T091 — Classificacao final de uma sessao (FR-054).
 *
 * Ordem dos criterios, aplicada exatamente nesta sequencia:
 *   1. maior pontuacao;
 *   2. menor quantidade de ativos de NEGOCIO criptografados;
 *   3. menor tempo de conclusao, considerado APENAS entre as equipes empatadas
 *      que venceram por protecao;
 *   4. persistindo o empate, as equipes COMPARTILHAM a posicao.
 *
 * GUARDRAIL (plan.md regra 1): isto e camada de LEITURA sobre o estado ja
 * persistido (`match_teams`, `assets`). Nao ha nenhuma decisao de jogo aqui e o
 * motor determinista de `apps/api/src/engine/` nao e tocado.
 *
 * GUARDRAIL: nenhuma linha de classificacao carrega gabarito. A classificacao e
 * visivel a todas as equipes da sessao, portanto so pode conter dados de placar
 * (nome, pontos, estado, ativos perdidos, tempo de conclusao).
 */
import type { RunStatus } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';

/** Qual criterio decidiu a posicao de uma linha empatada em pontos. */
export type TiebreakCriterion = 'ENCRYPTED_ASSETS' | 'COMPLETION_TIME';

/** Entrada da funcao pura de classificacao — sem nada de gabarito. */
export interface RankableRun {
  runId: string;
  teamName: string;
  score: number;
  status: RunStatus;
  /** Ativos de negocio (PCs + ERP) criptografados ao fim da rodada. */
  encryptedBusinessAssets: number;
  /** Tempo de jogo em que a rodada terminou; null se nao registrado. */
  endedAtGameMs: number | null;
}

export interface RankedRun extends RankableRun {
  /** Posicao 1-based; repetida quando ha empate persistente. */
  position: number;
  /** True quando a posicao e dividida com ao menos outra equipe. */
  sharedPosition: boolean;
  /** Criterio que quebrou o empate de pontos, ou null (sem empate / empate final). */
  tiebreakApplied: TiebreakCriterion | null;
}

/**
 * Estados que participam da classificacao competitiva. `ACTIVE` fica de fora
 * porque a classificacao e FINAL; `CANCELLED` e terminal administrativo e
 * explicitamente excluido do ranking (FR-009).
 */
const RANKABLE_STATUSES: readonly RunStatus[] = ['WON_PROTECTION', 'LOST_ERP', 'TIMEOUT'];

/** Apenas a vitoria por protecao habilita o desempate por tempo (FR-054). */
function eligibleForTimeTiebreak(run: RankableRun): boolean {
  // Sem `endedAtGameMs` a run nao entra no criterio de tempo: tratar null como
  // zero daria vantagem indevida a um dado inconsistente.
  return run.status === 'WON_PROTECTION' && run.endedAtGameMs !== null;
}

/**
 * Classifica as rodadas de uma sessao. FUNCAO PURA e deterministica: a mesma
 * entrada produz sempre a mesma saida, com desempate final estavel por nome de
 * equipe (o nome nao muda a POSICAO, apenas a ordem de listagem de empatados).
 */
export function rankRuns(runs: readonly RankableRun[]): RankedRun[] {
  const competing = runs.filter((r) => RANKABLE_STATUSES.includes(r.status));

  // Agrupa por pontuacao: o empate a resolver e sempre dentro de um grupo.
  const byScore = new Map<number, RankableRun[]>();
  for (const run of competing) {
    const group = byScore.get(run.score) ?? [];
    group.push(run);
    byScore.set(run.score, group);
  }

  const out: RankedRun[] = [];
  let nextPosition = 1;

  for (const score of [...byScore.keys()].sort((a, b) => b - a)) {
    const group = byScore.get(score)!;

    if (group.length === 1) {
      const only = group[0]!;
      out.push({ ...only, position: nextPosition, sharedPosition: false, tiebreakApplied: null });
      nextPosition += 1;
      continue;
    }

    // Criterio 2 e 3 dentro do grupo empatado em pontos.
    for (const resolved of resolveTiedGroup(group, nextPosition)) {
      out.push(resolved);
    }
    // A proxima posicao livre pula tantas casas quantas equipes empatadas —
    // duas equipes em 1o lugar deixam a seguinte em 3o.
    nextPosition += group.length;
  }

  return out;
}

/**
 * Resolve um grupo empatado em pontuacao aplicando os criterios 2, 3 e 4.
 */
function resolveTiedGroup(group: readonly RankableRun[], basePosition: number): RankedRun[] {
  // --- Criterio 2: menor quantidade de ativos de negocio criptografados ----
  const byEncrypted = new Map<number, RankableRun[]>();
  for (const run of group) {
    const bucket = byEncrypted.get(run.encryptedBusinessAssets) ?? [];
    bucket.push(run);
    byEncrypted.set(run.encryptedBusinessAssets, bucket);
  }
  const encryptedDecided = byEncrypted.size > 1;

  const out: RankedRun[] = [];
  let position = basePosition;

  for (const encrypted of [...byEncrypted.keys()].sort((a, b) => a - b)) {
    const bucket = byEncrypted.get(encrypted)!;

    if (bucket.length === 1) {
      const only = bucket[0]!;
      out.push({
        ...only,
        position,
        sharedPosition: false,
        tiebreakApplied: encryptedDecided ? 'ENCRYPTED_ASSETS' : null,
      });
      position += 1;
      continue;
    }

    // --- Criterio 3: tempo, apenas entre as empatadas que venceram por
    // protecao. As nao-elegiveis nao sao ordenadas por tempo entre si.
    const eligible = bucket.filter(eligibleForTimeTiebreak);
    const notEligible = bucket.filter((r) => !eligibleForTimeTiebreak(r));

    // O criterio de tempo so DECIDE algo se realmente separar runs do bucket:
    // ou ha vencedoras por protecao com tempos DIFERENTES, ou ha ao menos uma
    // vencedora por protecao que passa a frente de alguma nao-elegivel.
    const distinctTimes = new Set(eligible.map((r) => r.endedAtGameMs)).size;
    const timeDecides =
      eligible.length >= 1 && (distinctTimes > 1 || notEligible.length > 0);

    if (eligible.length === 0) {
      // Nenhuma venceu por protecao: empate persistente (criterio 4).
      for (const run of stableOrder(bucket)) {
        out.push({
          ...run,
          position,
          sharedPosition: bucket.length > 1,
          tiebreakApplied: encryptedDecided ? 'ENCRYPTED_ASSETS' : null,
        });
      }
      position += bucket.length;
      continue;
    }

    // As elegiveis ordenam-se por tempo crescente e vem sempre ANTES das
    // nao-elegiveis: se apenas uma das empatadas venceu por protecao, ela leva
    // o desempate por tempo mesmo tendo terminado depois.
    const orderedEligible = [...eligible].sort((a, b) => {
      const byTime = (a.endedAtGameMs ?? 0) - (b.endedAtGameMs ?? 0);
      return byTime !== 0 ? byTime : compareNames(a, b);
    });

    // Sub-grupos de elegiveis com o MESMO tempo compartilham posicao.
    let index = 0;
    while (index < orderedEligible.length) {
      const time = orderedEligible[index]!.endedAtGameMs;
      const sameTime = orderedEligible.filter((r) => r.endedAtGameMs === time);
      const shared = sameTime.length > 1;
      for (const run of sameTime) {
        out.push({
          ...run,
          position,
          sharedPosition: shared,
          // Quando o tempo nao separou ninguem (unica elegivel e nenhuma
          // nao-elegivel), o criterio efetivo foi o anterior.
          tiebreakApplied: timeDecides
            ? 'COMPLETION_TIME'
            : encryptedDecided
              ? 'ENCRYPTED_ASSETS'
              : null,
        });
      }
      position += sameTime.length;
      index += sameTime.length;
    }

    // As nao-elegiveis ficam atras e COMPARTILHAM a posicao entre si: o tempo
    // nao e criterio valido para elas (criterio 4).
    if (notEligible.length > 0) {
      for (const run of stableOrder(notEligible)) {
        out.push({
          ...run,
          position,
          sharedPosition: notEligible.length > 1,
          tiebreakApplied: notEligible.length > 1 ? null : 'COMPLETION_TIME',
        });
      }
      position += notEligible.length;
    }
  }

  return out;
}

function compareNames(a: RankableRun, b: RankableRun): number {
  const byName = a.teamName.localeCompare(b.teamName, 'pt-BR');
  return byName !== 0 ? byName : a.runId.localeCompare(b.runId);
}

/** Ordem de LISTAGEM estavel para empatados (nao altera a posicao). */
function stableOrder(runs: readonly RankableRun[]): RankableRun[] {
  return [...runs].sort(compareNames);
}

/**
 * Leitura das rodadas de uma sessao no formato classificavel. Nao consulta
 * `run_scenarios` em nenhuma hipotese — a classificacao e visivel a todas as
 * equipes e por isso nao pode nem tocar no gabarito.
 */
export class RankingService {
  constructor(private readonly handle: DatabaseHandle) {}

  rankableRuns(matchId: string): RankableRun[] {
    const rows = this.handle.db
      .prepare(
        `SELECT mt.id            AS runId,
                mt.team_name_snapshot AS teamName,
                mt.score         AS score,
                mt.status        AS status,
                mt.ended_at_game_ms AS endedAtGameMs,
                (SELECT COUNT(*) FROM assets a
                  WHERE a.run_id = mt.id
                    AND a.condition = 'ENCRYPTED'
                    AND a.role IN ('BUSINESS_PC','ERP')) AS encryptedBusinessAssets
           FROM match_teams mt
          WHERE mt.match_id = ?
          ORDER BY mt.team_name_snapshot`,
      )
      .all(matchId) as {
      runId: string;
      teamName: string;
      score: number;
      status: RunStatus;
      endedAtGameMs: number | null;
      encryptedBusinessAssets: number;
    }[];

    return rows.map((r) => ({
      runId: r.runId,
      teamName: r.teamName,
      score: r.score,
      status: r.status,
      endedAtGameMs: r.endedAtGameMs,
      encryptedBusinessAssets: r.encryptedBusinessAssets,
    }));
  }

  /** Classificacao final da sessao, pronta para serializacao. */
  finalRanking(matchId: string): RankedRun[] {
    return rankRuns(this.rankableRuns(matchId));
  }
}
