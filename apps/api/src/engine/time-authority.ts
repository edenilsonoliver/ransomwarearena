/**
 * Resolucao de precedencia temporal (T029) — FR-066, command-envelope.md.
 *
 * Regras, na ordem:
 * 1. Antes de avaliar qualquer comando, o motor avanca ao tempo autoritativo.
 * 2. Um evento com deadline `<= agora` VENCE o comando: uma acao recebida
 *    exatamente no milissegundo do deadline ja e tardia.
 * 3. Em empate entre eventos vencidos: o timeout global tem precedencia sobre
 *    acoes de jogador; o deadline de criptografia tem precedencia sobre um
 *    comando recebido no mesmo instante.
 *
 * Modulo puro: o tempo entra como parametro, nunca de `Date.now()`.
 */
import type { EngineScheduledEvent, ScheduledEventKind } from './state.js';

/**
 * Prioridade de desempate entre eventos vencidos no MESMO `dueGameMs`.
 * Menor numero = processado primeiro.
 */
const KIND_PRIORITY: Record<ScheduledEventKind, number> = {
  ROUND_TIMEOUT: 0, // timeout global antes de tudo
  ENCRYPT_DEADLINE: 1, // criptografia antes de acao de jogador
  ERP_FINAL_ALERT: 2,
  ALERT_START: 3,
  CONTAINMENT_EXPIRE: 4,
};

/**
 * Eventos pendentes cujo prazo ja venceu em `gameTimeMs`, em ordem de
 * processamento. Note o `<=`: no instante exato do deadline o evento ja venceu.
 */
export function dueEvents(
  scheduled: readonly EngineScheduledEvent[],
  gameTimeMs: number,
): EngineScheduledEvent[] {
  return scheduled
    .filter((e) => e.status === 'PENDING' && e.dueGameMs <= gameTimeMs)
    .sort((a, b) => {
      if (a.dueGameMs !== b.dueGameMs) return a.dueGameMs - b.dueGameMs;
      const byKind = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
      if (byKind !== 0) return byKind;
      // Desempate final estavel por id, para determinismo total.
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * True se uma acao de jogador recebida em `gameTimeMs` e TARDIA em relacao a um
 * deadline. Empate conta como tardia (o deadline vence).
 */
export function isLate(deadlineGameMs: number, gameTimeMs: number): boolean {
  return gameTimeMs >= deadlineGameMs;
}

/** Proximo deadline pendente, para dimensionar o proximo ciclo do scheduler. */
export function nextDueGameMs(scheduled: readonly EngineScheduledEvent[]): number | null {
  let min: number | null = null;
  for (const e of scheduled) {
    if (e.status !== 'PENDING') continue;
    if (min === null || e.dueGameMs < min) min = e.dueGameMs;
  }
  return min;
}
