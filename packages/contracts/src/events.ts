/**
 * Eventos de tempo real — contracts/realtime-events.md.
 *
 * Difundidos via WebSocket SOMENTE apos o commit da transacao que os gerou
 * (commit-then-publish). Payloads sao estritamente publicos: nunca contem
 * gabarito, fila de eventos futuros nem `isWinningFile`.
 */
import type {
  ContainmentMethod,
  LeaderboardRow,
  RunStatus,
  RunSnapshot,
} from './domain.js';

export const DOMAIN_EVENT_TYPES = [
  'RUN_STARTED',
  'ASSET_ALERT_STARTED',
  'ASSET_ISOLATED',
  'ASSET_ENCRYPTED',
  'FILE_CREATED',
  'LOGS_AVAILABLE',
  'SCORE_CHANGED',
  'INVESTIGATION_UPDATED',
  'DIAGNOSIS_RESULT',
  'RUN_ENDED',
  'MATCH_PAUSED',
  'MATCH_RESUMED',
  'CLOCK_SYNC',
  'PRESENCE_CHANGED',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export interface RunStartedPayload {
  snapshot: RunSnapshot;
}

export interface AssetAlertStartedPayload {
  assetId: string;
  deadlineGameMs: number;
}

export interface AssetIsolatedPayload {
  assetId: string;
  method: ContainmentMethod;
  pointsAwarded: number;
}

export interface AssetEncryptedPayload {
  assetId: string;
}

export interface FileCreatedPayload {
  assetId: string;
  fileName: string;
  /** Proibido: nenhum campo indica se este nome e a solucao (FR-040). */
}

export interface LogsAvailablePayload {
  count: number;
  untilGameMs: number;
}

export interface ScoreChangedPayload {
  newScore: number;
  delta: number;
  reason: string;
}

export interface InvestigationUpdatedPayload {
  revision: number;
}

export interface DiagnosisResultPayload {
  correct: boolean;
  attemptsUsed: number;
  attemptsRemaining: number;
  cooldownUntilGameMs: number | null;
  /** Mensagem generica: nunca aponta qual campo estava errado (FR-050). */
  message: string;
}

export interface RunEndedPayload {
  status: Exclude<RunStatus, 'ACTIVE'>;
  lostAssetsCount: number;
  finalScore: number;
}

export interface ClockSyncPayload {
  gameTimeMs: number;
  serverTimeUtc: string;
  matchPaused: boolean;
}

export interface PresenceChangedPayload {
  userId: string;
  displayName: string;
  connected: boolean;
}

export interface LeaderboardUpdatedPayload {
  rows: LeaderboardRow[];
}

export type DomainEventPayloadByType = {
  RUN_STARTED: RunStartedPayload;
  ASSET_ALERT_STARTED: AssetAlertStartedPayload;
  ASSET_ISOLATED: AssetIsolatedPayload;
  ASSET_ENCRYPTED: AssetEncryptedPayload;
  FILE_CREATED: FileCreatedPayload;
  LOGS_AVAILABLE: LogsAvailablePayload;
  SCORE_CHANGED: ScoreChangedPayload;
  INVESTIGATION_UPDATED: InvestigationUpdatedPayload;
  DIAGNOSIS_RESULT: DiagnosisResultPayload;
  RUN_ENDED: RunEndedPayload;
  MATCH_PAUSED: Record<string, never>;
  MATCH_RESUMED: Record<string, never>;
  CLOCK_SYNC: ClockSyncPayload;
  PRESENCE_CHANGED: PresenceChangedPayload;
};

export interface DomainEventEnvelope<T extends DomainEventType = DomainEventType> {
  eventId: string;
  /** Monotonica por run; usada para deduplicacao no cliente. */
  sequence: number;
  runId: string;
  type: T;
  gameTimeMs: number;
  payload: DomainEventPayloadByType[T];
}

export type AnyDomainEvent = {
  [T in DomainEventType]: DomainEventEnvelope<T>;
}[DomainEventType];

/**
 * Evento de dominio ainda nao numerado, produzido pelo motor puro.
 * A `sequence` e atribuida na persistencia (dentro da transacao).
 */
export interface PendingDomainEvent<T extends DomainEventType = DomainEventType> {
  type: T;
  gameTimeMs: number;
  payload: DomainEventPayloadByType[T];
}

export type AnyPendingDomainEvent = {
  [T in DomainEventType]: PendingDomainEvent<T>;
}[DomainEventType];
