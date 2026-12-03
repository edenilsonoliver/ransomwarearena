/**
 * Cliente HTTP tipado (T034).
 *
 * - Consome APENAS os tipos publicos de `@acme/contracts` (nunca tipos privados
 *   de cenario: `apps/web` nao pode importar nada de `apps/api`).
 * - Sessao por cookie HttpOnly: nada de token em `localStorage`.
 * - Envia o header CSRF em toda mutacao (padrao double-submit).
 */
import type {
  AuthenticatedIdentity,
  CommandEnvelope,
  CommandReceipt,
  LeaderboardRow,
  PublicVirtualFile,
  RunSnapshot,
} from '@acme/contracts';

/** DTOs administrativos — espelham a allowlist do servidor, sem gabarito. */
export interface AdminUser {
  userId: string;
  displayName: string;
  login: string;
  role: 'ADMIN' | 'FACILITATOR' | 'PLAYER';
  active: boolean;
  mustChangePassword: boolean;
}

export interface AdminUserPatch {
  displayName?: string;
  role?: 'ADMIN' | 'FACILITATOR' | 'PLAYER';
  active?: boolean;
  anonymize?: boolean;
}

export interface AdminTeam {
  teamId: string;
  name: string;
  color: string;
  active: boolean;
  members: { userId: string; displayName: string }[];
}

export interface AdminTeamPatch {
  name?: string;
  color?: string;
  active?: boolean;
  anonymize?: boolean;
  memberIds?: string[];
}

export interface MonitorParticipant {
  userId: string;
  displayName: string;
  ready: boolean;
}

/**
 * Gabarito de uma run, consultado explicitamente por ADMIN/FACILITATOR
 * (`GET /admin/runs/:runId/scenario-truth`). Contem campos que NUNCA aparecem
 * em nenhum outro DTO deste cliente — nao reutilizar fora da tela admin.
 */
export interface ScenarioTruth {
  runId: string;
  teamName: string;
  patientZeroAssetId: string;
  patientZeroHostname: string;
  vector: string;
}

export interface MonitorView {
  matchId: string;
  title: string;
  status: string;
  eligibility: { eligible: boolean; reason?: string; teamIds: string[] };
  runs: {
    runId: string;
    teamName: string;
    teamColor: string;
    status: string;
    score: number;
    assetsSummary: {
      total: number;
      normal: number;
      alert: number;
      encrypted: number;
      isolated: number;
    };
    /** ERP (a "joia da coroa") criptografado = derrota da equipe. */
    erpEncrypted: boolean;
    /** Diagnostico do SIEM (paciente zero + vetor) ja acertado pela equipe. */
    diagnosisSolved: boolean;
    /** Tempo de jogo (ms) em que a rodada terminou; null enquanto em andamento. */
    endedAtGameMs: number | null;
    participants: MonitorParticipant[];
  }[];
  lobby: { teamId: string; teamName: string; members: MonitorParticipant[] }[];
}

/** Linha de log do SIEM — espelha o DTO com allowlist do servidor. */
export interface SiemLogDto {
  logId: string;
  assetId: string;
  hostname: string;
  timestampUtc: string;
  source: string;
  eventType: string;
  summary: string;
  structured: Record<string, string>;
}

export interface SiemLogsPage {
  rows: SiemLogDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  facets: { sources: string[]; eventTypes: string[] };
}

export interface SiemLogQuery {
  assetId?: string;
  user?: string;
  ip?: string;
  source?: string;
  eventType?: string;
  text?: string;
  fromGameMs?: number;
  toGameMs?: number;
  /** Pagina em base 1, como o contrato da rota espera. */
  page?: number;
}

/** Painel de investigacao da propria equipe — nunca contem gabarito. */
export interface InvestigationDto {
  runId: string;
  draft: unknown;
  revision: number;
  updatedAtGameMs: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  maxAttempts: number;
  cooldownUntilGameMs: number | null;
  solved: boolean;
}

// --- User Story 4: resultados, classificacao e debriefing -------------------

/**
 * Linha da classificacao final. Espelha a allowlist do servidor: apenas dados
 * de placar, porque a classificacao e visivel a TODAS as equipes da sessao.
 */
export interface RankingRowDto {
  runId: string;
  teamName: string;
  score: number;
  status: string;
  encryptedBusinessAssets: number;
  endedAtGameMs: number | null;
  position: number;
  sharedPosition: boolean;
  tiebreakApplied: 'ENCRYPTED_ASSETS' | 'COMPLETION_TIME' | null;
}

/**
 * Debriefing da PROPRIA rodada. Contem o gabarito (vetor, paciente zero,
 * marcador) — o servidor so o entrega DEPOIS do encerramento global da sessao,
 * e nunca o de outra equipe.
 */
export interface DebriefingDto {
  runId: string;
  teamName: string;
  outcome: string;
  endedAtGameMs: number | null;
  finalScore: number;
  vector: string;
  patientZero: { assetId: string; hostname: string; fictionalUser: string };
  protectionMarker: string;
  evidence: {
    logId: string;
    hostname: string;
    source: string;
    eventType: string;
    summary: string;
    timestampUtc: string;
  }[];
  diagnosis: {
    solved: boolean;
    attemptsUsed: number;
    justification: string | null;
    submittedVector: string | null;
    submittedPatientZeroAssetId: string | null;
  };
  protectionFilesCreated: {
    assetId: string;
    hostname: string;
    displayName: string;
    createdAtGameMs: number;
  }[];
  containments: { assetId: string; hostname: string; method: string; points: number }[];
  lostAssets: { assetId: string; hostname: string; role: string; fictionalUser: string }[];
  erpOutcome: string;
  scoreBreakdown: { kind: string; count: number; points: number }[];
}

export interface ResultsDto {
  matchId: string;
  title: string;
  resultsPublished: boolean;
  gateReason: string;
  ranking: RankingRowDto[];
  debriefing: DebriefingDto | null;
}

/** Linha do historico por equipe/sessao (FR-056) — sem agregacao entre sessoes. */
export interface HistoryRowDto {
  matchId: string;
  matchTitle: string;
  matchStatus: string;
  teamId: string;
  teamName: string;
  runId: string;
  bestScore: number;
  status: string;
  endedAtGameMs: number | null;
  lostAssetsCount: number;
  scenarioVersion: string;
  rulesVersion: string;
  difficulty: Record<string, number>;
  resultsPublished: boolean;
  createdAt: string;
}

export const CSRF_HEADER = 'x-acme-csrf';
const CSRF_COOKIE = 'acme_csrf';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Corpo completo do erro, para respostas com detalhes (ex.: erros por linha). */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface CsvImportResult {
  users: { line: number; login: string; displayName: string; role: string; team: string | null }[];
  createdTeams: string[];
}

export interface CsvImportLineError {
  line: number;
  message: string;
}

/** Le o cookie CSRF (legivel por JS de proposito; a sessao segue HttpOnly). */
function readCsrfToken(): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${CSRF_COOKIE}=([^;]*)`));
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set(CSRF_HEADER, readCsrfToken());
  }

  const response = await fetch(`/api${path}`, {
    ...init,
    method,
    headers,
    // Necessario para o cookie de sessao viajar.
    credentials: 'same-origin',
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const err = body as { code?: string; message?: string } | null;
    throw new ApiError(
      response.status,
      err?.code ?? 'UNKNOWN',
      err?.message ?? 'Falha na requisicao.',
      body,
    );
  }
  return body as T;
}

export const apiClient = {
  login(login: string, password: string): Promise<{ userId: string; csrfToken: string }> {
    return request('/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) });
  },

  logout(): Promise<{ loggedOut: boolean }> {
    return request('/auth/logout', { method: 'POST' });
  },

  me(): Promise<AuthenticatedIdentity> {
    return request('/auth/me');
  },

  snapshot(runId: string): Promise<RunSnapshot> {
    return request(`/runs/${encodeURIComponent(runId)}/snapshot`);
  },

  assetFiles(runId: string, assetId: string): Promise<{ assetId: string; files: PublicVirtualFile[] }> {
    return request(
      `/runs/${encodeURIComponent(runId)}/assets/${encodeURIComponent(assetId)}/files`,
    );
  },

  /**
   * Despacha um comando. O `commandId` e gerado pelo chamador e reutilizado em
   * retries, garantindo idempotencia de ponta a ponta (FR-065).
   */
  sendCommand(runId: string, envelope: CommandEnvelope): Promise<CommandReceipt> {
    return request(`/runs/${encodeURIComponent(runId)}/commands`, {
      method: 'POST',
      body: JSON.stringify(envelope),
    });
  },

  /** Logs do SIEM da propria equipe, com filtros e paginacao de 50 linhas. */
  logs(runId: string, query: SiemLogQuery = {}): Promise<SiemLogsPage> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const qs = params.toString();
    return request(`/runs/${encodeURIComponent(runId)}/logs${qs ? `?${qs}` : ''}`);
  },

  investigation(runId: string): Promise<InvestigationDto> {
    return request(`/runs/${encodeURIComponent(runId)}/investigation`);
  },

  leaderboard(matchId: string): Promise<{
    matchId: string;
    allRunsFinished: boolean;
    resultsPublished: boolean;
    rows: LeaderboardRow[];
  }> {
    return request(`/matches/${encodeURIComponent(matchId)}/leaderboard`);
  },

  /**
   * Resultado final e debriefing (US4). O servidor devolve 403
   * `RESULTS_NOT_PUBLISHED` enquanto a sessao nao encerrar globalmente — o
   * chamador deve tratar esse erro como "ainda bloqueado", nunca insistir.
   */
  results(matchId: string): Promise<ResultsDto> {
    return request(`/matches/${encodeURIComponent(matchId)}/results`);
  },

  /** Historico por equipe/sessao. Rota de FACILITATOR+ (FR-056). */
  history(filter: { teamId?: string; matchId?: string } = {}): Promise<{ rows: HistoryRowDto[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter)) {
      if (value) params.set(key, value);
    }
    const qs = params.toString();
    return request(`/matches/history${qs ? `?${qs}` : ''}`);
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ changed: boolean }> {
    return request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  // --- Administracao (papel ADMIN, exceto listagem de equipes: FACILITATOR+) ---

  listUsers(): Promise<{ users: AdminUser[] }> {
    return request('/admin/users');
  },

  createUser(input: {
    displayName: string;
    login: string;
    password: string;
    role: 'ADMIN' | 'FACILITATOR' | 'PLAYER';
  }): Promise<AdminUser> {
    return request('/admin/users', { method: 'POST', body: JSON.stringify(input) });
  },

  patchUser(userId: string, patch: AdminUserPatch): Promise<AdminUser> {
    return request(`/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  /** A senha temporaria vem em claro UMA vez, para entrega ao usuario. */
  resetPassword(
    userId: string,
  ): Promise<{ userId: string; temporaryPassword: string; mustChangePassword: boolean }> {
    return request(`/admin/users/${encodeURIComponent(userId)}/reset-password`, {
      method: 'POST',
    });
  },

  importUsersCsv(csv: string): Promise<CsvImportResult> {
    return request('/admin/users/import', { method: 'POST', body: JSON.stringify({ csv }) });
  },

  listTeams(): Promise<{ teams: AdminTeam[] }> {
    return request('/admin/teams');
  },

  createTeam(input: { name: string; color?: string; memberIds?: string[] }): Promise<AdminTeam> {
    return request('/admin/teams', { method: 'POST', body: JSON.stringify(input) });
  },

  patchTeam(teamId: string, patch: AdminTeamPatch): Promise<AdminTeam> {
    return request(`/admin/teams/${encodeURIComponent(teamId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  listMatches(): Promise<{ matches: { matchId: string; title: string; status: string }[] }> {
    return request('/matches');
  },

  createMatch(input: { title: string; teamIds: string[] }): Promise<{ matchId: string }> {
    return request('/matches', { method: 'POST', body: JSON.stringify(input) });
  },

  monitor(matchId: string): Promise<MonitorView> {
    return request(`/admin/matches/${encodeURIComponent(matchId)}/monitor`);
  },

  scenarioTruth(runId: string): Promise<ScenarioTruth> {
    return request(`/admin/runs/${encodeURIComponent(runId)}/scenario-truth`);
  },

  startMatchForced(matchId: string, forceWithAbsent: boolean): Promise<{ started: boolean }> {
    return request(`/matches/${encodeURIComponent(matchId)}/start`, {
      method: 'POST',
      body: JSON.stringify({ forceWithAbsent }),
    });
  },

  pauseMatch(matchId: string): Promise<{ status: string }> {
    return request(`/matches/${encodeURIComponent(matchId)}/pause`, { method: 'POST' });
  },

  resumeMatch(matchId: string): Promise<{ status: string }> {
    return request(`/matches/${encodeURIComponent(matchId)}/resume`, { method: 'POST' });
  },

  cancelMatch(matchId: string, reason: string): Promise<{ status: string }> {
    return request(`/matches/${encodeURIComponent(matchId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  match(matchId: string): Promise<{ matchId: string; title: string; status: string; myRunId: string | null }> {
    return request(`/matches/${encodeURIComponent(matchId)}`);
  },

  ready(matchId: string): Promise<{ ready: boolean }> {
    return request(`/matches/${encodeURIComponent(matchId)}/ready`, {
      method: 'POST',
      body: JSON.stringify({ rulesAckVersion: 'v1' }),
    });
  },

  startMatch(matchId: string): Promise<{ started: boolean; runs: number }> {
    return request(`/matches/${encodeURIComponent(matchId)}/start`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
};

/** UUID v4 para `commandId`, com fallback quando `randomUUID` nao existe. */
export function newCommandId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
