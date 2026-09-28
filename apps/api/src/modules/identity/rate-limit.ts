/**
 * Rate limiting de login (T023).
 *
 * Requisito especifico da spec: uma turma inteira frequentemente compartilha o
 * mesmo IP (NAT da sala de treinamento). Por isso o limite por CONTA e estrito
 * (defesa real contra forca bruta) e o limite por ORIGEM e generoso o bastante
 * para nao bloquear a turma por causa de um colega que errou a senha.
 */

export interface RateLimitDecision {
  allowed: boolean;
  /** Segundos sugeridos no header `Retry-After` quando bloqueado. */
  retryAfterSeconds: number;
}

interface Bucket {
  failures: number;
  windowStartMs: number;
  blockedUntilMs: number;
}

export interface RateLimiterOptions {
  /** Falhas por conta antes de bloquear. */
  accountMaxFailures: number;
  accountWindowMs: number;
  accountBlockMs: number;
  /** Falhas por origem (IP) — generoso por causa de NAT compartilhado. */
  originMaxFailures: number;
  originWindowMs: number;
  originBlockMs: number;
}

export const DEFAULT_RATE_LIMIT: RateLimiterOptions = {
  accountMaxFailures: 5,
  accountWindowMs: 5 * 60 * 1000,
  accountBlockMs: 5 * 60 * 1000,
  originMaxFailures: 100,
  originWindowMs: 5 * 60 * 1000,
  originBlockMs: 60 * 1000,
};

export class LoginRateLimiter {
  private readonly accounts = new Map<string, Bucket>();
  private readonly origins = new Map<string, Bucket>();

  constructor(private readonly options: RateLimiterOptions = DEFAULT_RATE_LIMIT) {}

  private check(
    map: Map<string, Bucket>,
    key: string,
    nowMs: number,
    blockMs: number,
  ): RateLimitDecision {
    const bucket = map.get(key);
    if (bucket && bucket.blockedUntilMs > nowMs) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((bucket.blockedUntilMs - nowMs) / 1000),
      };
    }
    void blockMs;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Consultado ANTES de verificar a senha. */
  checkAllowed(loginNormalized: string, originIp: string, nowMs = Date.now()): RateLimitDecision {
    const byAccount = this.check(
      this.accounts,
      loginNormalized,
      nowMs,
      this.options.accountBlockMs,
    );
    if (!byAccount.allowed) return byAccount;
    return this.check(this.origins, originIp, nowMs, this.options.originBlockMs);
  }

  private registerFailure(
    map: Map<string, Bucket>,
    key: string,
    nowMs: number,
    windowMs: number,
    maxFailures: number,
    blockMs: number,
  ): void {
    const existing = map.get(key);
    const bucket: Bucket =
      existing && nowMs - existing.windowStartMs < windowMs
        ? existing
        : { failures: 0, windowStartMs: nowMs, blockedUntilMs: 0 };
    bucket.failures += 1;
    if (bucket.failures >= maxFailures) {
      bucket.blockedUntilMs = nowMs + blockMs;
      bucket.failures = 0;
      bucket.windowStartMs = nowMs;
    }
    map.set(key, bucket);
  }

  /** Registra uma tentativa de login FALHA. */
  recordFailure(loginNormalized: string, originIp: string, nowMs = Date.now()): void {
    this.registerFailure(
      this.accounts,
      loginNormalized,
      nowMs,
      this.options.accountWindowMs,
      this.options.accountMaxFailures,
      this.options.accountBlockMs,
    );
    this.registerFailure(
      this.origins,
      originIp,
      nowMs,
      this.options.originWindowMs,
      this.options.originMaxFailures,
      this.options.originBlockMs,
    );
  }

  /** Limpa os contadores da conta apos login bem-sucedido. */
  recordSuccess(loginNormalized: string): void {
    this.accounts.delete(loginNormalized);
  }
}
