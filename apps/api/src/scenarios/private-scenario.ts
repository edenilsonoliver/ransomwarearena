/**
 * Tipos PRIVADOS de cenario.
 *
 * GUARDRAIL (plan.md regra 2 / research.md risco 3): estes tipos vivem
 * EXCLUSIVAMENTE em `apps/api/src/scenarios/` e nunca podem ser importados por
 * `apps/web` nem por `packages/contracts`, nem serializados em qualquer resposta
 * HTTP ou evento de WebSocket. O lint (`eslint.config.js`) reforca isso
 * proibindo imports de `apps/api` naqueles dois pacotes.
 */
import type { AttackVector } from '@acme/contracts';

/** Gabarito de uma rodada. Nunca sai do backend. */
export interface ScenarioTruth {
  /** Nome normalizado do marcador de protecao (ex.: `rafua`). */
  protectionMarker: string;
  patientZeroAssetId: string;
  patientZeroHostname: string;
  patientZeroFictionalUser: string;
  vector: AttackVector;
  /** Ordem embaralhada dos 9 PCs vulneraveis. */
  targetOrder: string[];
}

export interface PrivateScenario {
  runId: string;
  seed: string;
  patientZeroAssetId: string;
  vector: AttackVector;
  targetOrder: string[];
  truth: ScenarioTruth;
  templateVersion: string;
}

/** Nome do marcador de protecao do cenario v1 (segredo — secao 7.3 do doc fonte). */
export const PROTECTION_MARKER_V1 = 'rafua';
