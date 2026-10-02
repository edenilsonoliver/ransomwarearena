/**
 * Avaliacao de condicoes terminais (T027) — FR-029 a FR-033.
 *
 * WON_PROTECTION: todos os ativos de negocio NAO criptografados (os 10 PCs e o
 *   ERP; terminais de TI excluidos) possuem o marcador valido, houve ao menos
 *   uma criacao valida pela propria equipe, E o diagnostico do SIEM foi
 *   acertado. Ativos em ALERT contam como "ainda nao criptografados"; ativos
 *   isolados contam como saudaveis. Proteger tudo sem o diagnostico e apenas
 *   um marco (ASSETS_PROTECTED): a rodada continua.
 * LOST_ERP: o ativo `role = ERP` atinge `condition = ENCRYPTED`.
 * TIMEOUT: `gameTimeMs >= roundDurationMs` sem resultado terminal previo.
 *
 * Alerta final do ERP: disparado quando os NOVE PCs de negocio diferentes do
 * paciente zero estao TODOS `ENCRYPTED`. O paciente zero nunca conta; PCs
 * isolados ou protegidos contam como salvos e nao disparam essa condicao.
 */
import { hasProtectionMarker } from './asset-transitions.js';
import { isBusinessAsset, type EngineAsset, type EngineRunState } from './state.js';

export type TerminalStatus = 'WON_PROTECTION' | 'LOST_ERP' | 'TIMEOUT';

/** Ativos de negocio sobreviventes (nao criptografados). */
export function survivingBusinessAssets(state: EngineRunState): EngineAsset[] {
  return state.assets.filter((a) => isBusinessAsset(a) && a.condition !== 'ENCRYPTED');
}

export function encryptedBusinessAssets(state: EngineRunState): EngineAsset[] {
  return state.assets.filter((a) => isBusinessAsset(a) && a.condition === 'ENCRYPTED');
}

/** True se todos os PCs vulneraveis (9, exclui paciente zero) estao criptografados. */
export function allVulnerablePcsEncrypted(state: EngineRunState): boolean {
  const vulnerable = state.assets.filter(
    (a) => a.role === 'BUSINESS_PC' && a.assetId !== state.patientZeroAssetId,
  );
  if (vulnerable.length === 0) return false;
  return vulnerable.every((a) => a.condition === 'ENCRYPTED');
}

/**
 * Marco de protecao: todos os ativos de negocio sobreviventes tem o marcador.
 * Nao encerra a rodada sozinho — concede os pontos de protecao e avisa a equipe.
 */
export function allSurvivorsProtected(state: EngineRunState): boolean {
  // Exige ao menos uma criacao valida do marcador pela propria equipe (FR-030):
  // o marcador pre-existente do paciente zero, por si so, nao conta.
  if (!state.teamCreatedMarker) return false;
  const surviving = survivingBusinessAssets(state);
  if (surviving.length === 0) return false;
  return surviving.every((a) => hasProtectionMarker(a, state.protectionMarker));
}

/** Vitoria: sobreviventes protegidos E diagnostico do SIEM acertado. */
export function isProtectionWin(state: EngineRunState): boolean {
  return state.diagnosisSolved && allSurvivorsProtected(state);
}

export function isErpEncrypted(state: EngineRunState): boolean {
  return state.assets.some((a) => a.role === 'ERP' && a.condition === 'ENCRYPTED');
}

/**
 * Avalia se a rodada atingiu uma condicao terminal no instante `gameTimeMs`.
 *
 * Precedencia (FR-066 / command-envelope.md): derrota por ERP tem precedencia
 * sobre vitoria (o ERP criptografado encerra imediatamente, FR-031); o timeout
 * global tem precedencia sobre acoes de jogador e e avaliado por ultimo, pois
 * so se aplica quando nao houve resultado anterior.
 */
export function evaluateTerminal(
  state: EngineRunState,
  gameTimeMs: number,
): TerminalStatus | null {
  if (state.status !== 'ACTIVE') return null;
  if (isErpEncrypted(state)) return 'LOST_ERP';
  if (isProtectionWin(state)) return 'WON_PROTECTION';
  if (gameTimeMs >= state.cadence.roundDurationMs) return 'TIMEOUT';
  return null;
}

/** Quantidade de ativos de negocio perdidos, exibida no `RUN_ENDED`. */
export function lostAssetsCount(state: EngineRunState): number {
  return encryptedBusinessAssets(state).length;
}

export function savedAssetsCount(state: EngineRunState): number {
  return survivingBusinessAssets(state).length;
}
