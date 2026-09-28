/**
 * Agendador de janelas de alerta por rodada (T026) — FR-022.
 *
 * - Exatamente UMA janela de alerta por PC de negocio diferente do paciente zero.
 * - Ordem embaralhada de forma determinística a partir da seed privada da run
 *   (persistida em `run_scenarios.target_order_json`).
 * - Primeiro alerta em +45.000ms; alertas subsequentes a cada 75.000ms.
 * - Um alerta simultaneo por equipe: o espacamento (75s) e maior que a janela
 *   de contencao (15s), o que garante isso pela propria cadencia.
 *
 * Funcao pura: nao sorteia com `Math.random()` — o embaralhamento deriva da seed.
 */
import type { RoundCadence, ScheduledEventKind } from './state.js';

/** PRNG determinístico (mulberry32) a partir de uma seed textual. */
export function seededRandom(seed: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Embaralhamento Fisher-Yates determinístico pela seed. */
export function shuffleWithSeed<T>(items: readonly T[], seed: string): T[] {
  const rnd = seededRandom(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    const a = out[i] as T;
    const b = out[j] as T;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

export interface PlannedEvent {
  kind: ScheduledEventKind;
  dueGameMs: number;
  assetId: string | null;
}

/**
 * Monta a fila inicial de eventos agendados de uma rodada: um `ALERT_START` por
 * PC vulneravel, na ordem dada, mais o `ROUND_TIMEOUT` global.
 *
 * `targetOrder` deve conter os 9 PCs de negocio diferentes do paciente zero.
 * O ERP nao e agendado aqui: sua janela final e condicional (FR-029).
 */
export function planInitialSchedule(
  targetOrder: readonly string[],
  cadence: RoundCadence,
): PlannedEvent[] {
  const planned: PlannedEvent[] = targetOrder.map((assetId, index) => ({
    kind: 'ALERT_START' as const,
    dueGameMs: cadence.firstAlertMs + index * cadence.alertIntervalMs,
    assetId,
  }));

  planned.push({ kind: 'ROUND_TIMEOUT', dueGameMs: cadence.roundDurationMs, assetId: null });
  return planned;
}

/**
 * Ordem embaralhada dos PCs vulneraveis: todos os PCs de negocio exceto o
 * paciente zero (que nunca e criptografado, FR-019).
 */
export function buildTargetOrder(
  businessPcAssetIds: readonly string[],
  patientZeroAssetId: string,
  seed: string,
): string[] {
  const vulnerable = businessPcAssetIds.filter((id) => id !== patientZeroAssetId);
  return shuffleWithSeed(vulnerable, `${seed}:target-order`);
}
