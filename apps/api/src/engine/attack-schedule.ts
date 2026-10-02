/**
 * Agendador de janelas de alerta por rodada (T026) — FR-022.
 *
 * - Exatamente UMA janela de alerta por PC de negocio diferente do paciente zero.
 * - Ordem embaralhada de forma determinística a partir da seed privada da run
 *   (persistida em `run_scenarios.target_order_json`).
 * - Primeiro alerta em +45.000ms; alertas subsequentes a cada 75.000ms.
 * - ONDAS: o plano agrupa os PCs em ondas de 1 a `maxAttackWaveSize` (padrao 3),
 *   com o tamanho de cada onda sorteado pela seed da equipe. Os ativos de uma onda
 *   comecam a piscar quase juntos — milissegundos de diferenca — e cada um tem os
 *   seus proprios prazos. Uma onda de N ativos ocupa N "casas" da agenda, entao o
 *   ritmo medio (um ativo a cada 75s) e a duracao total do plano nao mudam; o que
 *   muda e que os ataques chegam em rajadas, seguidas de uma pausa maior.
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

/** Diferenca (ms) entre dois ativos da MESMA onda: curta o bastante para ser uma rajada. */
export const WAVE_GAP_MIN_MS = 10;
export const WAVE_GAP_MAX_MS = 250;

/**
 * Sorteia o tamanho de cada onda (1..`maxSize`) ate cobrir `count` ativos.
 * Deterministico pela seed; `maxSize <= 1` devolve um ativo por onda.
 */
export function planWaveSizes(count: number, maxSize: number, seed: string): number[] {
  if (maxSize <= 1) return Array.from({ length: count }, () => 1);
  const rnd = seededRandom(`${seed}:waves`);
  const sizes: number[] = [];
  let left = count;
  while (left > 0) {
    const size = Math.min(left, 1 + Math.floor(rnd() * maxSize));
    sizes.push(size);
    left -= size;
  }
  return sizes;
}

/**
 * Monta a fila inicial de eventos agendados de uma rodada: um `ALERT_START` por
 * PC vulneravel, na ordem dada, mais o `ROUND_TIMEOUT` global.
 *
 * Com `seed`, os PCs sao agrupados em ondas (ver cabecalho). Sem `seed` nao ha
 * sorteio: cada PC tem a sua propria casa da agenda, como no plano sequencial.
 *
 * `targetOrder` deve conter os 9 PCs de negocio diferentes do paciente zero.
 * O ERP nao e agendado aqui: sua janela final e condicional (FR-029).
 */
export function planInitialSchedule(
  targetOrder: readonly string[],
  cadence: RoundCadence,
  seed?: string,
): PlannedEvent[] {
  const sizes =
    seed === undefined
      ? targetOrder.map(() => 1)
      : planWaveSizes(targetOrder.length, cadence.maxAttackWaveSize ?? 1, seed);
  const gap = seed === undefined ? null : seededRandom(`${seed}:wave-gaps`);

  const planned: PlannedEvent[] = [];
  let slot = 0;
  let next = 0;
  for (const size of sizes) {
    const base = cadence.firstAlertMs + slot * cadence.alertIntervalMs;
    let offset = 0;
    for (let i = 0; i < size; i += 1) {
      if (i > 0 && gap) {
        offset += WAVE_GAP_MIN_MS + Math.floor(gap() * (WAVE_GAP_MAX_MS - WAVE_GAP_MIN_MS + 1));
      }
      planned.push({
        kind: 'ALERT_START' as const,
        dueGameMs: base + offset,
        assetId: targetOrder[next]!,
      });
      next += 1;
    }
    slot += size;
  }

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
