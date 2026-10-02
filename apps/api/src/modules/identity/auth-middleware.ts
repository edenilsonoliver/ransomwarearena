/**
 * Autenticacao/autorizacao por papel e por vinculo de rodada (T021).
 *
 * FR-069: a associacao do usuario a uma run e revalidada NO SERVIDOR a cada
 * requisicao e a cada inscricao em canal — nunca confiada por vir da URL.
 * FR-070 / T011: a serializacao de saida passa pela allowlist por papel.
 */
import { RESPONSE_FIELD_ALLOWLIST, FORBIDDEN_PLAYER_FIELDS, type UserRole } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { SESSION_COOKIE, type SessionService, type SessionUser } from './session-service.js';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const unauthorized = (): HttpError =>
  new HttpError(401, 'UNAUTHENTICATED', 'Sessao ausente ou expirada.');
export const forbidden = (): HttpError =>
  new HttpError(403, 'FORBIDDEN', 'Sem permissao para este recurso.');
/** 404 (nao 403) para nao confirmar a existencia de recurso de outra equipe. */
export const notFound = (): HttpError =>
  new HttpError(404, 'NOT_FOUND', 'Recurso indisponivel.');

const ROLE_RANK: Readonly<Record<UserRole, number>> = Object.freeze({
  PLAYER: 0,
  FACILITATOR: 1,
  ADMIN: 2,
});

/** True se `role` atende ao minimo exigido. ADMIN >= FACILITATOR >= PLAYER. */
export function roleAtLeast(role: UserRole, minimum: UserRole): boolean {
  const actual = ROLE_RANK[role] ?? -1;
  const required = ROLE_RANK[minimum] ?? Number.MAX_SAFE_INTEGER;
  return actual >= required;
}

export interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
}

function readSessionToken(req: RequestLike): string | undefined {
  const fromCookie = req.cookies?.[SESSION_COOKIE];
  if (fromCookie) return fromCookie;
  // Fallback de parsing manual (util para o handshake de WebSocket).
  const raw = req.headers['cookie'];
  const header = Array.isArray(raw) ? raw.join('; ') : raw;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export class AuthGuard {
  constructor(
    private readonly handle: DatabaseHandle,
    private readonly sessions: SessionService,
  ) {}

  /** Exige uma sessao valida. Lanca 401 se ausente. */
  requireUser(req: RequestLike): SessionUser {
    const user = this.sessions.resolve(readSessionToken(req));
    if (!user) throw unauthorized();
    return user;
  }

  /** Exige uma sessao valida com papel minimo. */
  requireRole(req: RequestLike, minimum: UserRole): SessionUser {
    const user = this.requireUser(req);
    if (!roleAtLeast(user.role, minimum)) throw forbidden();
    return user;
  }

  /**
   * Revalida que o usuario pertence a run informada. Jogador: apenas via
   * `match_participants`. Facilitador/Admin: apenas nas sessoes sob sua
   * responsabilidade (facilitador) ou em qualquer uma (admin) — e mesmo assim
   * usando serializadores administrativos distintos dos de jogador.
   */
  authorizeRun(user: SessionUser, runId: string): { runId: string; matchId: string } {
    const run = this.handle.db
      .prepare('SELECT id AS runId, match_id AS matchId FROM match_teams WHERE id = ?')
      .get(runId) as { runId: string; matchId: string } | undefined;
    if (!run) throw notFound();

    if (user.role === 'PLAYER') {
      const member = this.handle.db
        .prepare('SELECT 1 AS ok FROM match_participants WHERE run_id = ? AND user_id = ?')
        .get(runId, user.userId) as { ok: number } | undefined;
      if (!member) throw notFound();
      return run;
    }

    if (user.role === 'FACILITATOR') {
      const assigned = this.handle.db
        .prepare('SELECT 1 AS ok FROM match_facilitators WHERE match_id = ? AND user_id = ?')
        .get(run.matchId, user.userId) as { ok: number } | undefined;
      if (!assigned) throw forbidden();
    }
    return run;
  }

  /**
   * Lista as runs que o usuario esta autorizado a acessar como jogador.
   *
   * So runs de sessoes ainda em curso (nao CANCELLED/FINISHED) podem aparecer
   * aqui: uma sessao cancelada ou encerrada nunca deve "prender" o jogador na
   * tela de jogo de uma rodada morta quando uma nova sessao e criada com a
   * mesma equipe (bug observado: `match_participants` acumula uma linha por
   * sessao e nunca e limpa ao cancelar/encerrar). Ordenado da sessao mais
   * recente para a mais antiga, para que o front sempre prefira a run ativa
   * mais nova caso exista mais de uma por algum motivo.
   */
  authorizedRunIds(user: SessionUser): string[] {
    return (
      this.handle.db
        .prepare(
          `SELECT mp.run_id AS runId
           FROM match_participants mp
           JOIN matches m ON m.id = mp.match_id
           WHERE mp.user_id = ? AND m.status NOT IN ('CANCELLED', 'FINISHED')
           ORDER BY m.created_at DESC`,
        )
        .all(user.userId) as { runId: string }[]
    ).map((r) => r.runId);
  }
}

/**
 * Projeta um objeto para os campos permitidos ao papel (allowlist de T011).
 * Falha alto (lanca) se um campo proibido aparecer — um bug de vazamento deve
 * quebrar o teste, nunca chegar silenciosamente ao cliente.
 */
export function project<T extends Record<string, unknown>>(
  source: T,
  allowed: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in source) out[key] = source[key];
  }
  assertNoForbiddenFields(out);
  return out;
}

/** Varredura recursiva por campos de gabarito em qualquer payload de saida. */
export function assertNoForbiddenFields(value: unknown, path = '$'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoForbiddenFields(item, `${path}[${i}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PLAYER_FIELDS.includes(key)) {
      throw new Error(`Vazamento de campo privado bloqueado: ${path}.${key}`);
    }
    assertNoForbiddenFields(child, `${path}.${key}`);
  }
}

export const PLAYER_ALLOWLIST = RESPONSE_FIELD_ALLOWLIST.PLAYER;

/**
 * Projecao SEM o guard de `assertNoForbiddenFields` — uso excepcional e restrito
 * a DDTOs que devem DELIBERADAMENTE conter um campo de `FORBIDDEN_PLAYER_FIELDS`
 * (hoje, apenas `RESPONSE_FIELD_ALLOWLIST.ADMIN.scenarioTruth`, consultado por
 * ADMIN/FACILITATOR na rota de gabarito). `FORBIDDEN_PLAYER_FIELDS` e um limite
 * por DESTINATARIO (jogador), nao uma proibicao absoluta do sistema — por isso
 * esta funcao existe separada de `project()`, que continua sendo a via normal e
 * protegida para todo DTO de jogador.
 */
export function projectUnguarded<T extends Record<string, unknown>>(
  source: T,
  allowed: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in source) out[key] = source[key];
  }
  return out;
}
