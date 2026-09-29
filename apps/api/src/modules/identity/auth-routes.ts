/**
 * Rotas de autenticacao e cadastro minimo.
 *
 * Escopo: `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` e
 * `POST /auth/change-password` (T084, concluido na Fase 2).
 *
 * A camada administrativa vive em arquivos separados, por exigencia de
 * `contracts/rest-api.md` ("rotas /admin/* fisicamente separadas das rotas de
 * jogo"): `admin-user-routes.ts`, `admin-team-routes.ts` (T080, T081).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  changePasswordBodySchema,
  loginBodySchema,
  type AuthenticatedIdentity,
} from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, HttpError } from './auth-middleware.js';
import { CSRF_HEADER } from './csrf-cors.js';
import { hashPassword, normalizeLogin, verifyPassword } from './password.js';
import { LoginRateLimiter } from './rate-limit.js';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  SessionService,
  sessionCookieOptions,
} from './session-service.js';

export interface AuthRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

function clientIp(request: FastifyRequest): string {
  return request.ip ?? 'unknown';
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const limiter = new LoginRateLimiter();

  app.post('/api/auth/login', { schema: { body: loginBodySchema } }, async (request, reply) => {
    const { login, password } = request.body as { login: string; password: string };
    const normalized = normalizeLogin(login);
    const ip = clientIp(request);

    const decision = limiter.checkAllowed(normalized, ip);
    if (!decision.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(decision.retryAfterSeconds))
        .send({ code: 'RATE_LIMITED', message: 'Muitas tentativas. Tente novamente em instantes.' });
    }

    const row = deps.handle.db
      .prepare(
        'SELECT id, password_hash, active, must_change_password FROM users WHERE login_normalized = ?',
      )
      .get(normalized) as
      | { id: string; password_hash: string; active: number; must_change_password: number }
      | undefined;

    // Mensagem identica para login inexistente, senha errada ou conta inativa:
    // nunca revela qual dos tres e o caso.
    const genericFailure = () => {
      limiter.recordFailure(normalized, ip);
      return reply
        .code(401)
        .send({ code: 'INVALID_CREDENTIALS', message: 'Credenciais invalidas.' });
    };

    if (!row || row.active !== 1) return genericFailure();
    const ok = await verifyPassword(row.password_hash, password);
    if (!ok) return genericFailure();

    limiter.recordSuccess(normalized);
    const session = deps.sessions.issue(row.id);
    const csrf = SessionService.newCsrfToken();

    return reply
      .setCookie(SESSION_COOKIE, session.token, sessionCookieOptions())
      // O cookie CSRF e legivel pelo JS do app (padrao double-submit).
      .setCookie(CSRF_COOKIE, csrf, { ...sessionCookieOptions(), httpOnly: false })
      .send({
        userId: row.id,
        mustChangePassword: row.must_change_password === 1,
        csrfToken: csrf,
        csrfHeader: CSRF_HEADER,
      });
  });

  app.post('/api/auth/logout', async (request, reply: FastifyReply) => {
    const token = (request as unknown as { cookies?: Record<string, string> }).cookies?.[
      SESSION_COOKIE
    ];
    deps.sessions.revokeByToken(token); // idempotente
    return reply
      .clearCookie(SESSION_COOKIE, { path: '/' })
      .clearCookie(CSRF_COOKIE, { path: '/' })
      .send({ loggedOut: true });
  });

  app.get('/api/auth/me', async (request) => {
    const user = guard.requireUser(request);
    const identity: AuthenticatedIdentity = {
      userId: user.userId,
      displayName: user.displayName,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      authorizedRunIds: guard.authorizedRunIds(user),
    };
    return identity; // nunca inclui password_hash
  });

  app.post(
    '/api/auth/change-password',
    {
      schema: { body: changePasswordBodySchema },
      preValidation: async (request) => {
        guard.requireUser(request);
      },
    },
    async (request) => {
      const user = guard.requireUser(request);
      const { currentPassword, newPassword } = request.body as {
        currentPassword: string;
        newPassword: string;
      };

      const row = deps.handle.db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(user.userId) as { password_hash: string } | undefined;
      if (!row) throw new HttpError(401, 'UNAUTHENTICATED', 'Sessao invalida.');
      if (!(await verifyPassword(row.password_hash, currentPassword))) {
        throw new HttpError(400, 'INVALID_CREDENTIALS', 'Senha atual incorreta.');
      }

      const hash = await hashPassword(newPassword);
      deps.handle.db
        .prepare(
          'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
        )
        .run(hash, new Date().toISOString(), user.userId);
      // Revoga as outras sessoes do usuario.
      deps.sessions.revokeAllForUser(user.userId);
      return { changed: true };
    },
  );

}
