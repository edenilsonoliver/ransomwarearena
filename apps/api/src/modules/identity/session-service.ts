/**
 * Sessao opaca server-side (T020, research.md secao 4).
 *
 * - O token e opaco e aleatorio; o servidor guarda apenas o SHA-256 dele.
 * - Cookie `HttpOnly`, `Secure`, `SameSite=Strict` — nunca token em localStorage.
 * - Rotacao do token apos login (previne fixacao de sessao).
 * - Revogacao imediata no logout, na troca de senha e na desativacao da conta.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { UserRole } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';

export const SESSION_COOKIE = 'acme_session';
export const CSRF_COOKIE = 'acme_csrf';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h: cobre uma jornada de treinamento

export interface SessionUser {
  userId: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
  active: boolean;
}

export interface IssuedSession {
  /** Token em claro — devolvido UMA vez para ir ao cookie; nunca persistido. */
  token: string;
  sessionId: string;
  expiresAt: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface CookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: 'strict';
  path: string;
  maxAge: number;
}

export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    // Em producao sempre true; configuravel apenas para dev em http://localhost.
    secure: process.env.ACME_COOKIE_SECURE !== 'false',
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

/** Avisa quem mantem conexoes vivas (WebSocket) que as sessoes de um usuario foram revogadas. */
export type SessionRevokedListener = (userId: string) => void;

export class SessionService {
  private readonly revokedListeners = new Set<SessionRevokedListener>();

  constructor(private readonly handle: DatabaseHandle) {}

  /** Registra um ouvinte de revogacao; devolve a funcao que o remove. */
  onRevoked(listener: SessionRevokedListener): () => void {
    this.revokedListeners.add(listener);
    return () => this.revokedListeners.delete(listener);
  }

  private notifyRevoked(userId: string): void {
    for (const listener of this.revokedListeners) {
      try {
        listener(userId);
      } catch {
        /* um ouvinte com defeito nunca impede a revogacao */
      }
    }
  }

  /** Cria uma sessao nova para o usuario e revoga as anteriores (rotacao). */
  issue(userId: string, now = new Date()): IssuedSession {
    const token = randomBytes(32).toString('base64url');
    const sessionId = randomUUID();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

    this.handle.transaction(() => {
      this.handle.db
        .prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(now.toISOString(), userId);
      this.handle.db
        .prepare(
          `INSERT INTO auth_sessions (id, token_hash, user_id, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(sessionId, hashToken(token), userId, now.toISOString(), expiresAt);
    });

    // As sessoes anteriores foram revogadas na rotacao: conexoes vivas delas caem.
    this.notifyRevoked(userId);
    return { token, sessionId, expiresAt };
  }

  /** Resolve o usuario de um token, ou null se invalido/expirado/revogado. */
  resolve(token: string | undefined, now = new Date()): SessionUser | null {
    if (!token) return null;
    const row = this.handle.db
      .prepare(
        `SELECT u.id AS userId, u.display_name AS displayName, u.role AS role,
                u.must_change_password AS mustChangePassword, u.active AS active
           FROM auth_sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ?
            AND s.revoked_at IS NULL
            AND s.expires_at > ?`,
      )
      .get(hashToken(token), now.toISOString()) as
      | {
          userId: string;
          displayName: string;
          role: UserRole;
          mustChangePassword: number;
          active: number;
        }
      | undefined;

    if (!row) return null;
    // Conta desativada perde acesso imediatamente (FR-003).
    if (row.active !== 1) return null;

    return {
      userId: row.userId,
      displayName: row.displayName,
      role: row.role,
      mustChangePassword: row.mustChangePassword === 1,
      active: true,
    };
  }

  /** Revoga a sessao de um token. Idempotente (FR: logout idempotente). */
  revokeByToken(token: string | undefined, now = new Date()): void {
    if (!token) return;
    const owner = this.handle.db
      .prepare('SELECT user_id AS userId FROM auth_sessions WHERE token_hash = ?')
      .get(hashToken(token)) as { userId: string } | undefined;
    this.handle.db
      .prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(now.toISOString(), hashToken(token));
    if (owner) this.notifyRevoked(owner.userId);
  }

  /** Revoga todas as sessoes de um usuario (troca de senha, desativacao). */
  revokeAllForUser(userId: string, now = new Date()): void {
    this.handle.db
      .prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now.toISOString(), userId);
    this.notifyRevoked(userId);
  }

  /** Gera um token CSRF vinculado a sessao (padrao double-submit cookie). */
  static newCsrfToken(): string {
    return randomBytes(24).toString('base64url');
  }
}
