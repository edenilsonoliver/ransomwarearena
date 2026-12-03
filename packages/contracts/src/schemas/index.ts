/**
 * JSON Schemas de validacao de entrada (Fastify) para as rotas de
 * `contracts/rest-api.md`, mais a allowlist de campos de resposta por papel.
 *
 * Nenhuma rota publica aceita `points`, `isCorrect`, `hasWon`, `gameTimeMs` ou
 * qualquer horario declarado pelo cliente — por isso todos os schemas de corpo
 * usam `additionalProperties: false`.
 */
import { ATTACK_VECTORS, LOG_SOURCES, USER_ROLES } from '../domain.js';
import { COMMAND_TYPES } from '../commands.js';

const uuid = { type: 'string', minLength: 8, maxLength: 64 } as const;

export const loginBodySchema = {
  type: 'object',
  required: ['login', 'password'],
  additionalProperties: false,
  properties: {
    login: { type: 'string', minLength: 1, maxLength: 120 },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

export const changePasswordBodySchema = {
  type: 'object',
  required: ['currentPassword', 'newPassword'],
  additionalProperties: false,
  properties: {
    currentPassword: { type: 'string', minLength: 1, maxLength: 200 },
    newPassword: { type: 'string', minLength: 10, maxLength: 200 },
  },
} as const;

export const createUserBodySchema = {
  type: 'object',
  required: ['displayName', 'login', 'password', 'role'],
  additionalProperties: false,
  properties: {
    displayName: { type: 'string', minLength: 1, maxLength: 120 },
    login: { type: 'string', minLength: 3, maxLength: 120 },
    password: { type: 'string', minLength: 10, maxLength: 200 },
    role: { type: 'string', enum: [...USER_ROLES] },
  },
} as const;

export const createTeamBodySchema = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    color: { type: 'string', maxLength: 32 },
    memberIds: { type: 'array', maxItems: 24, items: uuid },
  },
} as const;

/**
 * Alteracao de conta (T080). Todos os campos opcionais, mas ao menos um deve
 * vir preenchido — `minProperties: 1` evita um PATCH vazio silencioso.
 * `active: false` e desativacao logica; nao existe rota de exclusao fisica.
 */
export const patchUserBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    displayName: { type: 'string', minLength: 1, maxLength: 120 },
    role: { type: 'string', enum: [...USER_ROLES] },
    active: { type: 'boolean' },
    /** Anonimizacao irreversivel do nome de exibicao e do login (FR-003). */
    anonymize: { type: 'boolean' },
  },
} as const;

/** Alteracao de equipe e da sua composicao vigente (T081). */
export const patchTeamBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    color: { type: 'string', maxLength: 32 },
    active: { type: 'boolean' },
    anonymize: { type: 'boolean' },
    /** Substitui a composicao vigente pela lista informada. */
    memberIds: { type: 'array', maxItems: 24, items: uuid },
  },
} as const;

export const createMatchBodySchema = {
  type: 'object',
  required: ['title', 'teamIds'],
  additionalProperties: false,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 160 },
    teamIds: { type: 'array', minItems: 1, maxItems: 20, items: uuid },
    config: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roundDurationMs: { type: 'integer', minimum: 60000, maximum: 7200000 },
        firstAlertMs: { type: 'integer', minimum: 1000, maximum: 600000 },
        alertIntervalMs: { type: 'integer', minimum: 1000, maximum: 600000 },
        containmentWindowMs: { type: 'integer', minimum: 1000, maximum: 120000 },
        erpAlertDelayMs: { type: 'integer', minimum: 0, maximum: 120000 },
        erpWindowMs: { type: 'integer', minimum: 1000, maximum: 120000 },
        // Duracao sorteada de uma contencao; max = 0 desliga a expiracao.
        containmentTtlMinMs: { type: 'integer', minimum: 0, maximum: 1200000 },
        containmentTtlMaxMs: { type: 'integer', minimum: 0, maximum: 1200000 },
        reattackDelayMs: { type: 'integer', minimum: 0, maximum: 120000 },
        // Maior onda do plano inicial (ativos criptografados quase juntos); 1 = um por vez.
        maxAttackWaveSize: { type: 'integer', minimum: 1, maximum: 5 },
      },
    },
  },
} as const;

export const readyBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    rulesAckVersion: { type: 'string', maxLength: 32 },
  },
} as const;

export const startMatchBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    /** Confirmacao explicita para iniciar com ausentes (FR-010). */
    forceWithAbsent: { type: 'boolean' },
  },
} as const;

export const cancelMatchBodySchema = {
  type: 'object',
  required: ['reason'],
  additionalProperties: false,
  properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } },
} as const;

export const commandEnvelopeSchema = {
  type: 'object',
  required: ['commandId', 'type', 'payload'],
  additionalProperties: false,
  properties: {
    commandId: uuid,
    type: { type: 'string', enum: [...COMMAND_TYPES] },
    assetId: uuid,
    expectedAssetRevision: { type: 'integer', minimum: 0 },
    payload: {
      type: 'object',
      additionalProperties: true,
      properties: {
        targetIp: { type: 'string', maxLength: 45 },
        name: { type: 'string', minLength: 1, maxLength: 128 },
        draft: {},
        patientZeroAssetId: uuid,
        vector: { type: 'string', enum: [...ATTACK_VECTORS] },
        evidenceIds: { type: 'array', maxItems: 50, items: uuid },
        justification: { type: 'string', maxLength: 1000 },
        fictionalUser: { type: 'string', maxLength: 120 },
      },
    },
  },
} as const;

export const logsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    fromGameMs: { type: 'integer', minimum: 0 },
    toGameMs: { type: 'integer', minimum: 0 },
    assetId: uuid,
    user: { type: 'string', maxLength: 120 },
    ip: { type: 'string', maxLength: 45 },
    source: { type: 'string', enum: [...LOG_SOURCES] },
    eventType: { type: 'string', maxLength: 80 },
    text: { type: 'string', maxLength: 200 },
    page: { type: 'integer', minimum: 1, maximum: 1000 },
  },
} as const;

/**
 * Allowlist de campos de resposta por papel (FR-070, rest-api.md).
 * Serializadores de jogador e de administracao sao fisicamente distintos: um
 * `PLAYER` nunca recebe campos de gabarito, mesmo por engano de reuso de DTO.
 */
export const RESPONSE_FIELD_ALLOWLIST = Object.freeze({
  PLAYER: Object.freeze({
    asset: [
      'assetId',
      'inventoryCode',
      'role',
      'hostname',
      'ip',
      'fictionalUser',
      'condition',
      'connectivity',
      'alertDeadlineMs',
      'revision',
      'fileCount',
    ],
    run: [
      'runId',
      'matchId',
      'teamName',
      'status',
      'matchStatus',
      'score',
      'gameTimeMs',
      'roundDurationMs',
      'serverTimeUtc',
      'sequence',
      'assets',
      'firewallRules',
      'lostAssetsCount',
      'savedAssetsCount',
      'connectedTeammates',
    ],
    leaderboardRow: ['runId', 'teamName', 'score', 'status', 'lostAssetsCount'],
  }),
  FACILITATOR: Object.freeze({
    /** Acrescenta apenas dados de monitoramento em rota /admin separada. */
    monitor: [
      'runId',
      'teamName',
      'teamColor',
      'status',
      'score',
      'assetsSummary',
      'erpEncrypted',
      'diagnosisSolved',
      'endedAtGameMs',
      'participants',
    ],
  }),
  ADMIN: Object.freeze({
    user: ['userId', 'displayName', 'login', 'role', 'active', 'mustChangePassword'],
    team: ['teamId', 'name', 'color', 'active', 'members'],
    /**
     * Gabarito de uma rodada (FR-069/US3) — rota administrativa dedicada,
     * JAMAIS reaproveitada pelo serializador de jogador (`PLAYER`). Os nomes
     * de campo aqui SAO exatamente os de `FORBIDDEN_PLAYER_FIELDS`: a lista
     * la e um limite por DESTINATARIO (jogador), nao uma proibicao absoluta.
     */
    scenarioTruth: [
      'runId',
      'teamName',
      'patientZeroAssetId',
      'patientZeroHostname',
      'vector',
    ],
  }),
});

/** Campos proibidos em QUALQUER resposta ou evento entregue a um jogador. */
export const FORBIDDEN_PLAYER_FIELDS = Object.freeze([
  'seed',
  'patientZeroAssetId',
  'patient_zero_asset_id',
  'vector',
  'targetOrder',
  'target_order_json',
  'truth',
  'truth_json',
  'isWinningFile',
  'protectionMarkerName',
  'scheduledEvents',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
]);
