/**
 * Envelope de comando — contracts/command-envelope.md.
 *
 * Todo comando de mutacao passa por `POST /runs/:runId/commands` e e idempotente
 * pelo par (runId, commandId) + hash do payload. O ator NUNCA vem no payload:
 * e sempre inferido da sessao autenticada.
 */
import type { AttackVector } from './domain.js';

export const COMMAND_TYPES = [
  'FIREWALL_BLOCK',
  'DISABLE_NIC',
  'CREATE_FILE',
  'SAVE_INVESTIGATION_DRAFT',
  'SUBMIT_DIAGNOSIS',
] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];

export interface FirewallBlockPayload {
  targetIp: string;
}

/** `DISABLE_NIC` nao tem payload proprio (o alvo vem em `assetId`). */
export type DisableNicPayload = Record<string, never>;

export interface CreateFilePayload {
  /** Nome como digitado; a normalizacao/validacao acontece no servidor. */
  name: string;
}

export interface SaveInvestigationDraftPayload {
  draft: unknown;
}

export interface SubmitDiagnosisPayload {
  patientZeroAssetId: string;
  vector: AttackVector;
  evidenceIds: string[];
  justification: string;
  fictionalUser?: string;
}

export type CommandPayloadByType = {
  FIREWALL_BLOCK: FirewallBlockPayload;
  DISABLE_NIC: DisableNicPayload;
  CREATE_FILE: CreateFilePayload;
  SAVE_INVESTIGATION_DRAFT: SaveInvestigationDraftPayload;
  SUBMIT_DIAGNOSIS: SubmitDiagnosisPayload;
};

export interface CommandEnvelopeBase<T extends CommandType> {
  /** UUID gerado pelo cliente; chave de idempotencia. */
  commandId: string;
  type: T;
  /** Obrigatorio para comandos que afetam um ativo especifico. */
  assetId?: string;
  /**
   * Concorrencia otimista por ativo. Quando enviado, bloqueia apenas comandos
   * sobre ESSE ativo desatualizado — nunca comandos independentes.
   */
  expectedAssetRevision?: number;
  payload: CommandPayloadByType[T];
}

export type CommandEnvelope =
  | CommandEnvelopeBase<'FIREWALL_BLOCK'>
  | CommandEnvelopeBase<'DISABLE_NIC'>
  | CommandEnvelopeBase<'CREATE_FILE'>
  | CommandEnvelopeBase<'SAVE_INVESTIGATION_DRAFT'>
  | CommandEnvelopeBase<'SUBMIT_DIAGNOSIS'>;

/** Codigos explicitos de resultado por tipo de comando. */
export const COMMAND_RESULTS = [
  'CONTAINED',
  'FILE_CREATED',
  'DRAFT_SAVED',
  'DIAGNOSIS_CORRECT',
  'DIAGNOSIS_INCORRECT',
  'REJECTED_OUT_OF_WINDOW',
  'REJECTED_ALREADY_CONTAINED',
  'REJECTED_ENCRYPTED',
  'REJECTED_WRONG_TEAM',
  'REJECTED_NOT_TARGETABLE',
  'REJECTED_RUN_ENDED',
  'REJECTED_INVALID_NAME',
  'REJECTED_FILE_LIMIT',
  'REJECTED_STALE_REVISION',
  'REJECTED_TARGET_IP_MISMATCH',
  'REJECTED_COOLDOWN',
  'REJECTED_ATTEMPT_LIMIT',
] as const;
export type CommandResult = (typeof COMMAND_RESULTS)[number];

/** Recibo devolvido pelo servidor (e rearmazenado para retries identicos). */
export interface CommandReceipt {
  accepted: boolean;
  commandId: string;
  result: CommandResult;
  /** Pontos concedidos por ESTA chamada apenas (0 se nenhum). */
  pointsAwarded: number;
  /** Presente quando o comando afeta um ativo especifico. */
  assetRevision?: number;
  /** Sequencia publica atual de eventos de dominio da run. */
  sequence: number;
  /** Mensagem generica e segura para exibicao; nunca revela gabarito. */
  message?: string;
}
