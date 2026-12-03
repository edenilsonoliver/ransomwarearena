/**
 * Destaque do modo telao para equipes que terminaram o desafio antes do tempo.
 *
 * Funcoes puras (sem React) para poderem ser testadas sem navegador.
 *
 * - `WON_PROTECTION` e o desafio concluido: destaque grande, com a posicao de
 *   chegada ("1o a concluir", "2o a concluir"...) pela ordem do tempo de jogo.
 * - `LOST_ERP` tambem termina antes do tempo, mas como derrota: marcacao discreta
 *   so para a plateia saber que a equipe saiu da disputa.
 * - `ACTIVE`, `TIMEOUT` e `CANCELLED` nao ganham marcacao: nao ha "terminou antes".
 */

export interface FinishableRun {
  runId: string;
  status: string;
  endedAtGameMs: number | null;
}

export interface FinishMark {
  kind: 'COMPLETED' | 'ELIMINATED';
  /** Posicao entre as equipes que concluiram (1 = primeira); so em COMPLETED. */
  place: number | null;
  /** Tempo de jogo da conclusao, em ms; null se o servidor nao informou. */
  atGameMs: number | null;
}

/** mm:ss a partir do tempo de jogo; "--:--" quando nao ha tempo. */
export function formatFinishTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '--:--';
  const total = Math.floor(ms / 1000);
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Marcacao de cada equipe que ja terminou, por `runId`. Equipes empatadas no
 * mesmo instante dividem a posicao (como no desempate de resultados).
 */
export function computeFinishMarks(runs: readonly FinishableRun[]): Map<string, FinishMark> {
  const marks = new Map<string, FinishMark>();

  const winners = runs
    .filter((r) => r.status === 'WON_PROTECTION')
    .sort((a, b) => (a.endedAtGameMs ?? Infinity) - (b.endedAtGameMs ?? Infinity));
  let place = 0;
  let previous: number | null | undefined;
  winners.forEach((run, index) => {
    // Posicao por competicao padrao: empate repete o numero, o seguinte pula.
    if (index === 0 || run.endedAtGameMs !== previous) place = index + 1;
    previous = run.endedAtGameMs;
    marks.set(run.runId, { kind: 'COMPLETED', place, atGameMs: run.endedAtGameMs });
  });

  for (const run of runs) {
    if (run.status === 'LOST_ERP') {
      marks.set(run.runId, { kind: 'ELIMINATED', place: null, atGameMs: run.endedAtGameMs });
    }
  }
  return marks;
}

/** "1º a concluir", "2º a concluir"... ("1o" em fonte monoespacada se confunde com "lo"). */
export function placeLabel(place: number): string {
  return `${place}º a concluir`;
}
