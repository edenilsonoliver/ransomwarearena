/**
 * Geracao de cenario privado por rodada (T048) — FR-019, FR-020, FR-022.
 *
 * - Sorteia 1 dos 10 PCs de negocio como paciente zero (nunca TI, nunca ERP).
 * - Sorteia o vetor de entrada entre PHISHING, USB e PIRATED_SOFTWARE, de forma
 *   independente por equipe (repeticoes entre equipes sao legitimas).
 * - Gera a seed privada e a ordem embaralhada dos 9 PCs vulneraveis.
 *
 * A seed e gerada no BACKEND com `randomBytes` e nunca sai dele.
 */
import { randomBytes } from 'node:crypto';
import { ATTACK_VECTORS, type AttackVector } from '@acme/contracts';
import { buildTargetOrder, seededRandom } from '../engine/attack-schedule.js';
import { PROTECTION_MARKER_V1, type PrivateScenario } from './private-scenario.js';

export const SCENARIO_TEMPLATE_VERSION = 'v1';

export interface AssetRef {
  assetId: string;
  inventoryCode: string;
  role: string;
  hostname: string;
  fictionalUser: string;
}

export interface GenerateScenarioInput {
  runId: string;
  assets: readonly AssetRef[];
  /** Seed explicita para testes determinísticos; em producao e aleatoria. */
  seed?: string;
}

export function newScenarioSeed(): string {
  return randomBytes(16).toString('hex');
}

/**
 * Gera o cenario privado de uma rodada. Funcao determinística dada a seed —
 * a mesma seed sempre produz o mesmo paciente zero, vetor e ordem de alvos,
 * o que permite ambientes de QA reproduziveis (quickstart.md cenario 4).
 */
export function generatePrivateScenario(input: GenerateScenarioInput): PrivateScenario {
  const seed = input.seed ?? newScenarioSeed();

  const businessPcs = input.assets.filter((a) => a.role === 'BUSINESS_PC');
  if (businessPcs.length === 0) {
    throw new Error('Cenario requer ao menos um PC de negocio para sortear o paciente zero.');
  }

  // Sorteios derivados da seed, com sub-chaves distintas para independencia.
  const pickPz = seededRandom(`${seed}:patient-zero`);
  const patientZero = businessPcs[Math.floor(pickPz() * businessPcs.length)] as AssetRef;

  const pickVector = seededRandom(`${seed}:vector`);
  const vector = ATTACK_VECTORS[Math.floor(pickVector() * ATTACK_VECTORS.length)] as AttackVector;

  const targetOrder = buildTargetOrder(
    businessPcs.map((a) => a.assetId),
    patientZero.assetId,
    seed,
  );

  return {
    runId: input.runId,
    seed,
    patientZeroAssetId: patientZero.assetId,
    vector,
    targetOrder,
    templateVersion: SCENARIO_TEMPLATE_VERSION,
    truth: {
      protectionMarker: PROTECTION_MARKER_V1,
      patientZeroAssetId: patientZero.assetId,
      patientZeroHostname: patientZero.hostname,
      patientZeroFictionalUser: patientZero.fictionalUser,
      vector,
      targetOrder,
    },
  };
}
