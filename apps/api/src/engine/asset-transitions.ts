/**
 * Transicoes de estado de um ativo (T025) — data-model.md "Maquina de estados".
 *
 * NORMAL (sem marcador) --[slot de ataque]--> ALERT (deadline = agora + 10s)
 * NORMAL (com marcador) --[slot de ataque]--> NORMAL (execucao suprimida)
 * ALERT --[firewall antes do prazo]--> NORMAL + ISOLATED_FW (+10, uma vez)
 * ALERT --[NIC antes do prazo]-------> NORMAL + NIC_DISABLED (+5, uma vez)
 * ALERT --[marcador criado antes do prazo]--> NORMAL (cancela deadline, 0 pontos)
 * NORMAL + ISOLATED_FW|NIC_DISABLED (sem marcador)
 *        --[contencao expira]---------> NORMAL + CONNECTED (volta a ser alvo)
 * ALERT --[prazo atingido]-----------> ENCRYPTED (somente resgate)
 * ENCRYPTED --[qualquer comando]-----> rejeitado, estado inalterado
 *
 * Funcoes puras: recebem o ativo e devolvem um novo ativo. Nenhuma I/O.
 */
import { SCORE_POINTS, type ContainmentMethod } from '@acme/contracts';
import { isProtectionMarker } from './file-name.js';
import {
  CONTAINMENT_SCORE_KIND,
  containmentDedupKey,
  isItConsole,
  type EngineAsset,
  type ScoreEffect,
} from './state.js';

/** True se o ativo possui o marcador de protecao valido da rodada. */
export function hasProtectionMarker(asset: EngineAsset, marker: string): boolean {
  return asset.files.some((f) => isProtectionMarker(f, marker));
}

export type AlertOutcome =
  | { started: true; asset: EngineAsset; deadlineGameMs: number }
  /** `SUPPRESSED`: o ativo ja estava protegido — a execucao e suprimida. */
  | { started: false; reason: 'SUPPRESSED' | 'NOT_TARGETABLE' | 'ALREADY_ATTACKED'; asset: EngineAsset };

/** Inicia a janela de alerta de um ativo, se ele for elegivel. */
export function startAlert(
  asset: EngineAsset,
  gameTimeMs: number,
  containmentWindowMs: number,
  marker: string,
): AlertOutcome {
  // Terminais de TI nunca entram em ALERT nem ENCRYPTED.
  if (isItConsole(asset)) return { started: false, reason: 'NOT_TARGETABLE', asset };
  if (asset.condition === 'ENCRYPTED') return { started: false, reason: 'NOT_TARGETABLE', asset };
  if (asset.condition === 'ALERT') return { started: false, reason: 'ALREADY_ATTACKED', asset };

  // Um ativo ja protegido pelo marcador nao entra em alerta (execucao suprimida).
  if (hasProtectionMarker(asset, marker)) {
    return {
      started: false,
      reason: 'SUPPRESSED',
      asset: { ...asset, attackConsumed: true, revision: asset.revision + 1 },
    };
  }

  const deadlineGameMs = gameTimeMs + containmentWindowMs;
  return {
    started: true,
    deadlineGameMs,
    asset: {
      ...asset,
      condition: 'ALERT',
      alertDeadlineMs: deadlineGameMs,
      attackConsumed: true,
      revision: asset.revision + 1,
    },
  };
}

export type ContainmentRejection =
  | 'REJECTED_OUT_OF_WINDOW'
  | 'REJECTED_ENCRYPTED'
  | 'REJECTED_NOT_TARGETABLE'
  | 'REJECTED_ALREADY_CONTAINED';

export type ContainmentOutcome =
  | { contained: true; asset: EngineAsset; score: ScoreEffect | null }
  | { contained: false; reason: ContainmentRejection };

/**
 * Aplica uma contencao (firewall ou NIC) a um ativo em alerta.
 *
 * Precedencia temporal (FR-066 / command-envelope.md): um comando recebido
 * EXATAMENTE no milissegundo do deadline ja e tardio — a criptografia vence.
 * Por isso a comparacao e `gameTimeMs >= deadline`.
 */
export function containAsset(
  asset: EngineAsset,
  method: ContainmentMethod,
  gameTimeMs: number,
  runId: string,
): ContainmentOutcome {
  if (isItConsole(asset)) return { contained: false, reason: 'REJECTED_NOT_TARGETABLE' };
  if (asset.condition === 'ENCRYPTED') return { contained: false, reason: 'REJECTED_ENCRYPTED' };
  // Contencao so e permitida durante a janela de alerta ativa (FR-024).
  if (asset.condition !== 'ALERT' || asset.alertDeadlineMs === null) {
    return { contained: false, reason: 'REJECTED_OUT_OF_WINDOW' };
  }
  if (gameTimeMs >= asset.alertDeadlineMs) {
    return { contained: false, reason: 'REJECTED_OUT_OF_WINDOW' };
  }

  const kind = CONTAINMENT_SCORE_KIND[method];
  // Firewall e NIC sao alternativas NAO cumulativas: um premio por ativo.
  const score: ScoreEffect | null = asset.containmentScored
    ? null
    : {
        kind,
        points: SCORE_POINTS[kind],
        assetId: asset.assetId,
        dedupKey: containmentDedupKey(runId, asset.assetId),
      };

  return {
    contained: true,
    score,
    asset: {
      ...asset,
      condition: 'NORMAL',
      connectivity: method === 'FIREWALL' ? 'ISOLATED_FW' : 'NIC_DISABLED',
      alertDeadlineMs: null,
      containmentScored: true,
      revision: asset.revision + 1,
    },
  };
}

export type ReleaseOutcome =
  | { released: true; asset: EngineAsset; method: ContainmentMethod }
  /** Nada a desfazer: ja conectado, fora de NORMAL ou protegido pelo marcador. */
  | { released: false };

/**
 * O agente malicioso desfaz a contencao (firewall/NIC) de um ativo: ele volta a
 * ficar CONNECTED e, portanto, suscetivel a um novo ataque.
 *
 * Um ativo com o marcador de protecao nunca e tocado — essa protecao e
 * permanente e independe da conectividade.
 */
export function releaseContainment(asset: EngineAsset, marker: string): ReleaseOutcome {
  if (asset.connectivity === 'CONNECTED') return { released: false };
  if (asset.condition !== 'NORMAL') return { released: false };
  if (hasProtectionMarker(asset, marker)) return { released: false };

  return {
    released: true,
    method: asset.connectivity === 'ISOLATED_FW' ? 'FIREWALL' : 'NIC',
    asset: { ...asset, connectivity: 'CONNECTED', revision: asset.revision + 1 },
  };
}

/**
 * Aplica o marcador de protecao a um ativo, cancelando um alerta pendente sem
 * conceder pontos de contencao (FR-025). Ativos isolados continuam acessiveis
 * como console local, entao a conectividade e PRESERVADA.
 */
export function applyProtectionMarker(asset: EngineAsset, normalizedName: string): EngineAsset {
  const files = asset.files.includes(normalizedName)
    ? asset.files
    : [...asset.files, normalizedName];
  return {
    ...asset,
    files,
    // Cancela o deadline pendente; nao mexe em connectivity.
    condition: asset.condition === 'ALERT' ? 'NORMAL' : asset.condition,
    alertDeadlineMs: asset.condition === 'ALERT' ? null : asset.alertDeadlineMs,
    revision: asset.revision + 1,
  };
}

/** Transiciona um ativo para ENCRYPTED (prazo expirado sem salvamento). */
export function encryptAsset(asset: EngineAsset): EngineAsset {
  return {
    ...asset,
    condition: 'ENCRYPTED',
    alertDeadlineMs: null,
    revision: asset.revision + 1,
  };
}
