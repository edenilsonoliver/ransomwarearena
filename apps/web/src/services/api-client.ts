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

export const CSRF_HEADER = 'x-acme-csrf';
const CSRF_COOKIE = 'acme_csrf';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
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

  leaderboard(
    matchId: string,
  ): Promise<{ matchId: string; allRunsFinished: boolean; rows: LeaderboardRow[] }> {
    return request(`/matches/${encodeURIComponent(matchId)}/leaderboard`);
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
