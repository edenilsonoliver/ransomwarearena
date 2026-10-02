/**
 * Tipos de estado do motor determinístico.
 *
 * GUARDRAIL (plan.md): este modulo e parte de uma biblioteca PURA. Nao importa
 * Fastify, socket, nem `better-sqlite3`, e nunca chama `Date.now()` ou
 * `setTimeout`. O tempo de jogo entra sempre como parametro `gameTimeMs`.
 */
import type {
  AssetRole,
  Condition,
  Connectivity,
  ContainmentMethod,
  RunStatus,
  ScoreKind,
} from '@acme/contracts';

/** Cadencia da rodada (matches.config_json). Defaults em data-model.md. */
export interface RoundCadence {
  roundDurationMs: number;
  firstAlertMs: number;
  alertIntervalMs: number;
  containmentWindowMs: number;
  /** Atraso do alerta final do ERP apos a criptografia do 9o PC vulneravel. */
  erpAlertDelayMs: number;
  erpWindowMs: number;
  /**
   * Duracao sorteada de uma contencao (firewall/NIC): passado esse tempo o agente
   * malicioso desfaz o bloqueio e o host volta a ser alvo. O sorteio fica entre
   * min e max; `containmentTtlMaxMs <= 0` desliga a expiracao.
   */
  containmentTtlMinMs: number;
  containmentTtlMaxMs: number;
  /** Intervalo entre a remocao da contencao e o novo ataque ao mesmo host. */
  reattackDelayMs: number;
  /**
   * Tamanho maximo de uma "onda" do plano inicial: ate N ativos comecam a ser
   * criptografados quase juntos (milissegundos de diferenca). O tamanho de cada
   * onda e sorteado entre 1 e N, pela seed da equipe. 1 = um ativo por vez.
   */
  maxAttackWaveSize: number;
}

export const DEFAULT_CADENCE: RoundCadence = Object.freeze({
  roundDurationMs: 1_200_000,
  firstAlertMs: 45_000,
  alertIntervalMs: 75_000,
  containmentWindowMs: 10_000,
  erpAlertDelayMs: 15_000,
  erpWindowMs: 10_000,
  containmentTtlMinMs: 60_000,
  containmentTtlMaxMs: 150_000,
  reattackDelayMs: 20_000,
  maxAttackWaveSize: 3,
});

/** Estado de um ativo dentro do motor. */
export interface EngineAsset {
  assetId: string;
  inventoryCode: string;
  role: AssetRole;
  hostname: string;
  ip: string;
  fictionalUser: string;
  condition: Condition;
  connectivity: Connectivity;
  alertDeadlineMs: number | null;
  revision: number;
  /** Nomes normalizados dos arquivos virtuais presentes neste ativo. */
  files: string[];
  /** True se este ativo ja gerou um evento de pontuacao de contencao. */
  containmentScored: boolean;
  /** True se o ativo ja consumiu sua unica janela de ataque da rodada. */
  attackConsumed: boolean;
}

export type ScheduledEventKind =
  | 'ALERT_START'
  | 'ENCRYPT_DEADLINE'
  | 'ERP_FINAL_ALERT'
  | 'CONTAINMENT_EXPIRE'
  | 'ROUND_TIMEOUT';

/** Evento futuro autoritativo. NUNCA serializado ao cliente (FR-070). */
export interface EngineScheduledEvent {
  id: string;
  kind: ScheduledEventKind;
  dueGameMs: number;
  assetId: string | null;
  status: 'PENDING' | 'PROCESSED' | 'SUPPRESSED';
}

/** Estado completo e autossuficiente de uma rodada, do ponto de vista do motor. */
export interface EngineRunState {
  runId: string;
  status: RunStatus;
  score: number;
  cadence: RoundCadence;
  assets: EngineAsset[];
  scheduled: EngineScheduledEvent[];
  /**
   * Nome normalizado do marcador de protecao desta rodada. É segredo de
   * cenario: entra no motor pelo contexto autorizado do servidor e NUNCA sai
   * em nenhum evento de dominio ou DTO publico.
   */
  protectionMarker: string;
  /**
   * Seed privada da rodada. O motor nao tem RNG proprio: o sorteio da duracao
   * das contencoes deriva dela (e do ativo), o que o mantem deterministico e
   * reproduzivel em QA. Segredo de cenario: nunca sai em evento ou DTO.
   */
  scenarioSeed: string;
  /** Ao menos uma criacao valida do marcador feita pela propria equipe (FR-030). */
  teamCreatedMarker: boolean;
  /** A equipe ja acertou o diagnostico do SIEM — condicao para a vitoria. */
  diagnosisSolved: boolean;
  /** Ativo sorteado como paciente zero — nunca criptografado, nunca publicado. */
  patientZeroAssetId: string;
  endedAtGameMs: number | null;
  endReason: string | null;
  /** Chaves de deduplicacao de pontuacao ja aplicadas nesta rodada. */
  appliedScoreKeys: string[];
}

/** Um efeito de pontuacao produzido pelo motor, a ser persistido em score_events. */
export interface ScoreEffect {
  kind: ScoreKind;
  points: number;
  assetId: string | null;
  dedupKey: string;
}

/** Contexto autorizado: quem age, validado antes de chamar o motor. */
export interface AuthorizedContext {
  actorId: string;
  runId: string;
}

/** Comandos que o motor entende (subconjunto de US1). */
export type EngineCommand =
  | { type: 'FIREWALL_BLOCK'; assetId: string; expectedAssetRevision?: number; targetIp: string }
  | { type: 'DISABLE_NIC'; assetId: string; expectedAssetRevision?: number }
  | { type: 'CREATE_FILE'; assetId: string; expectedAssetRevision?: number; name: string };

export const CONTAINMENT_SCORE_KIND: Record<ContainmentMethod, ScoreKind> = {
  FIREWALL: 'FIREWALL_CONTAINMENT',
  NIC: 'NIC_CONTAINMENT',
};

/** Ativos de negocio: entram na verificacao de vitoria. TI fica de fora. */
export function isBusinessAsset(asset: EngineAsset): boolean {
  return asset.role === 'BUSINESS_PC' || asset.role === 'ERP';
}

/** Terminais de TI nunca sofrem ataque nem recebem o marcador. */
export function isItConsole(asset: EngineAsset): boolean {
  return asset.role === 'SECURITY_CONSOLE' || asset.role === 'SIEM_CONSOLE';
}

export function findAsset(state: EngineRunState, assetId: string): EngineAsset | undefined {
  return state.assets.find((a) => a.assetId === assetId);
}

/** Chave de deduplicacao de contencao: uma unica premiacao por ativo (FR-024). */
export function containmentDedupKey(runId: string, assetId: string): string {
  return `run:${runId}:asset:${assetId}:containment`;
}

export function protectionWinDedupKey(runId: string): string {
  return `run:${runId}:protection-win`;
}

export function diagnosisDedupKey(runId: string): string {
  return `run:${runId}:diagnosis`;
}

/** Clone raso-profundo o suficiente para manter o motor livre de mutacao externa. */
export function cloneState(state: EngineRunState): EngineRunState {
  return {
    ...state,
    assets: state.assets.map((a) => ({ ...a, files: [...a.files] })),
    scheduled: state.scheduled.map((s) => ({ ...s })),
    appliedScoreKeys: [...state.appliedScoreKeys],
    cadence: { ...state.cadence },
  };
}
