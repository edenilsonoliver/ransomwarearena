/**
 * Limites de tentativa do diagnostico (FR-050).
 *
 * Em modulo proprio para que o servico de leitura do painel e o handler de
 * submissao compartilhem as constantes sem dependencia circular.
 */

/** Cooldown entre tentativas, em tempo de JOGO (pausa nao consome cooldown). */
export const DIAGNOSIS_COOLDOWN_MS = 60_000;

/** Maximo de tentativas por equipe/rodada. */
export const MAX_DIAGNOSIS_ATTEMPTS = 3;

/** Tamanho maximo da justificativa (FR-048). */
export const MAX_JUSTIFICATION_LENGTH = 1_000;

/** Minimo de evidencias, obrigatoriamente de fontes diferentes (FR-048). */
export const MIN_EVIDENCE_COUNT = 2;
