/**
 * Tipos publicos de dominio compartilhados entre `apps/api` e `apps/web`.
 *
 * GUARDRAIL (plan.md / research.md risco 3): este pacote NUNCA pode conter
 * `PrivateScenario`, paciente zero, vetor sorteado, fila de eventos futuros,
 * nome do marcador de protecao ou qualquer campo de gabarito. Esses tipos vivem
 * exclusivamente em `apps/api/src/scenarios/` e nao sao importaveis daqui.
 */

/** Condicao visivel de um ativo (data-model.md / spec.md FR-016). */
export const CONDITIONS = ['NORMAL', 'ALERT', 'ENCRYPTED'] as const;
export type Condition = (typeof CONDITIONS)[number];

/** Conectividade de um ativo, separada da condicao (secao 6.1 do doc fonte). */
export const CONNECTIVITIES = ['CONNECTED', 'ISOLATED_FW', 'NIC_DISABLED'] as const;
export type Connectivity = (typeof CONNECTIVITIES)[number];

/** Papel de um ativo dentro da rodada. */
export const ASSET_ROLES = ['BUSINESS_PC', 'ERP', 'SECURITY_CONSOLE', 'SIEM_CONSOLE'] as const;
export type AssetRole = (typeof ASSET_ROLES)[number];

/** Estado terminal (ou ativo) da rodada de uma equipe. */
export const RUN_STATUSES = [
  'ACTIVE',
  'WON_PROTECTION',
  'LOST_ERP',
  'TIMEOUT',
  'CANCELLED',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Ciclo de vida de uma sessao (FR-009). */
export const MATCH_STATUSES = [
  'DRAFT',
  'LOBBY',
  'RUNNING',
  'PAUSED',
  'FINISHED',
  'CANCELLED',
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

/** Papeis de usuario (FR-001, FR-005). */
export const USER_ROLES = ['ADMIN', 'FACILITATOR', 'PLAYER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Metodo de contencao premiada (FR-024). */
export const CONTAINMENT_METHODS = ['FIREWALL', 'NIC'] as const;
export type ContainmentMethod = (typeof CONTAINMENT_METHODS)[number];

/** Motivos de pontuacao permitidos (FR-052). Nao existe outro. */
export const SCORE_KINDS = [
  'FIREWALL_CONTAINMENT',
  'NIC_CONTAINMENT',
  'DIAGNOSIS_CORRECT',
  'PROTECTION_WIN',
] as const;
export type ScoreKind = (typeof SCORE_KINDS)[number];

/** Tabela de pontos — unica fonte publica dos valores (FR-052). */
export const SCORE_POINTS: Readonly<Record<ScoreKind, number>> = Object.freeze({
  FIREWALL_CONTAINMENT: 10,
  NIC_CONTAINMENT: 5,
  DIAGNOSIS_CORRECT: 500,
  PROTECTION_WIN: 500,
});

/**
 * Vetores de entrada possiveis. Publicar a LISTA de opcoes e necessario para o
 * formulario de diagnostico (FR-048); qual deles foi sorteado em uma rodada e
 * segredo e nunca trafega ao cliente.
 */
export const ATTACK_VECTORS = ['PHISHING', 'USB', 'PIRATED_SOFTWARE'] as const;
export type AttackVector = (typeof ATTACK_VECTORS)[number];

/** Fontes de log do SIEM (usadas em filtros publicos). */
export const LOG_SOURCES = ['MAIL', 'ENDPOINT', 'USB', 'BROWSER', 'NETWORK', 'FIREWALL'] as const;
export type LogSource = (typeof LOG_SOURCES)[number];

/** Visao publica de um ativo — o que um jogador da propria equipe pode ver. */
export interface PublicAsset {
  assetId: string;
  inventoryCode: string;
  role: AssetRole;
  hostname: string;
  ip: string;
  fictionalUser: string;
  condition: Condition;
  connectivity: Connectivity;
  /** Prazo do alerta em tempo de jogo; null fora de alerta. */
  alertDeadlineMs: number | null;
  revision: number;
  /** Quantidade de arquivos virtuais; nunca indica qual e a solucao (FR-040). */
  fileCount: number;
  // Deliberadamente NAO existe um campo "protegido": ele entregaria o paciente
  // zero no instante 0 e confirmaria cada chute de nome de arquivo (FR-040).
}

/** Arquivo virtual visivel no explorador de um ativo (FR-037). */
export interface PublicVirtualFile {
  fileId: string;
  displayName: string;
  virtualDirectory: string;
  createdAtGameMs: number;
  /** Nunca existe um campo `isWinningFile` neste DTO (FR-040). */
}

/** Regra de firewall ativa, visivel no console da propria equipe. */
export interface PublicFirewallRule {
  ruleId: string;
  assetId: string;
  targetIp: string;
  action: 'BLOCK';
  direction: 'BOTH';
  enabled: boolean;
  createdAtGameMs: number;
}

/** Snapshot publico de uma rodada — base de reconexao (FR-067). */
export interface RunSnapshot {
  runId: string;
  matchId: string;
  teamName: string;
  status: RunStatus;
  matchStatus: MatchStatus;
  score: number;
  gameTimeMs: number;
  roundDurationMs: number;
  serverTimeUtc: string;
  /** Sequencia publica do ultimo evento de dominio incluido neste snapshot. */
  sequence: number;
  assets: PublicAsset[];
  firewallRules: PublicFirewallRule[];
  lostAssetsCount: number;
  savedAssetsCount: number;
  connectedTeammates: string[];
}

/** Linha do placar durante a sessao — sem gabarito nem detalhe de outra equipe. */
export interface LeaderboardRow {
  runId: string;
  teamName: string;
  score: number;
  status: RunStatus;
  lostAssetsCount: number;
}

/** Identidade do usuario autenticado (`GET /auth/me`). Nunca inclui hash. */
export interface AuthenticatedIdentity {
  userId: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
  /** Runs que o usuario esta autorizado a acessar (sempre revalidado no servidor). */
  authorizedRunIds: string[];
}
