/**
 * CSRF (double-submit cookie) e CORS restrito a origem do app (T022).
 *
 * Como o frontend e servido pela MESMA origem da API em producao
 * (research.md secao 6), CORS e por allowlist estrita e credenciada; nenhuma
 * origem curinga e aceita. Toda rota de mutacao exige o header CSRF, exceto o
 * proprio login (que ainda nao tem sessao) — mas o login valida `Origin`.
 */
import { timingSafeEqual } from 'node:crypto';
import { CSRF_COOKIE } from './session-service.js';
import { HttpError, type RequestLike } from './auth-middleware.js';

export const CSRF_HEADER = 'x-acme-csrf';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function allowedOrigins(): string[] {
  const raw = process.env.ACME_ALLOWED_ORIGINS;
  if (raw && raw.trim().length > 0) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return ['http://localhost:3000', 'http://localhost:5173'];
}

export function isOriginAllowed(origin: string | undefined): boolean {
  // Requisicao de mesma origem (sem header Origin) e legitima.
  if (!origin) return true;
  return allowedOrigins().includes(origin);
}

function headerValue(req: RequestLike, name: string): string | undefined {
  const raw = req.headers[name];
  return Array.isArray(raw) ? raw[0] : raw;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Valida CSRF em metodos de mutacao. `requireToken = false` para `/auth/login`,
 * onde ainda nao existe cookie de sessao — nesse caso apenas a origem e checada.
 */
export function assertCsrf(req: RequestLike, method: string, requireToken = true): void {
  const origin = headerValue(req, 'origin');
  if (!isOriginAllowed(origin)) {
    throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Origem nao permitida.');
  }
  if (SAFE_METHODS.has(method.toUpperCase())) return;
  if (!requireToken) return;

  const fromHeader = headerValue(req, CSRF_HEADER);
  const fromCookie = req.cookies?.[CSRF_COOKIE];
  if (!fromHeader || !fromCookie || !constantTimeEquals(fromHeader, fromCookie)) {
    throw new HttpError(403, 'CSRF_INVALID', 'Token CSRF ausente ou invalido.');
  }
}

/** Headers de CORS para uma origem permitida (sempre credenciado, nunca `*`). */
export function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin || !isOriginAllowed(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
    'access-control-allow-headers': `content-type,${CSRF_HEADER}`,
    vary: 'Origin',
  };
}
