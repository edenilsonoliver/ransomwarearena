/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Harness HTTP+WebSocket de integracao: aplicacao Fastify REAL (via `inject`),
 * banco temporario e login com senha real. Complementa `harness.ts` (que fala
 * direto com os servicos) para testar autenticacao, CSRF, autorizacao e tempo
 * real.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../apps/api/src/app.js';
import { openAndMigrate, type DatabaseHandle } from '../../apps/api/src/db/connection.js';
import type { GameScheduler } from '../../apps/api/src/engine/scheduler.js';
import { hashPassword } from '../../apps/api/src/modules/identity/password.js';
import type { EventPublisher } from '../../apps/api/src/modules/realtime/event-publisher.js';

export const PASSWORD = 'senha-de-teste-123';

export interface Session {
  cookie: string;
  csrf: string;
  userId: string;
}

export interface HttpHarness {
  handle: DatabaseHandle;
  app: FastifyInstance;
  publisher: EventPublisher;
  scheduler: GameScheduler;
  createUser(login: string, role: 'ADMIN' | 'FACILITATOR' | 'PLAYER'): Promise<string>;
  login(login: string): Promise<Session>;
  call(
    session: Session | null,
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: unknown,
  ): Promise<{ status: number; json: any; body: string }>;
  /** Abre um WebSocket autenticado e assina a run. Devolve os eventos recebidos. */
  openWs(
    session: Session,
    runId: string,
    afterSequence?: number,
  ): Promise<{ events: any[]; frames: any[]; closed: { code: number } | null; close(): void }>;
  cleanup(): Promise<void>;
}

export async function createHttpHarness(): Promise<HttpHarness> {
  process.env.ACME_COOKIE_SECURE = 'false';
  process.env.ACME_LOG_LEVEL = 'silent';
  const dir = mkdtempSync(join(tmpdir(), 'acme-http-it-'));
  const handle = await openAndMigrate(join(dir, 'arena.sqlite'));
  const { app, publisher, scheduler } = await buildApp(handle);
  await app.ready();

  const h: HttpHarness = {
    handle,
    app,
    publisher,
    scheduler,
    async createUser(login, role) {
      const id = randomUUID();
      const now = new Date().toISOString();
      handle.db
        .prepare(
          `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                              must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        )
        .run(id, login, login, await hashPassword(PASSWORD), role, now, now);
      return id;
    },
    async login(login) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { login, password: PASSWORD },
      });
      if (res.statusCode !== 200) throw new Error(`login de ${login}: ${res.statusCode} ${res.body}`);
      const json = res.json() as { csrfToken: string; userId: string };
      return {
        cookie: res.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
        csrf: json.csrfToken,
        userId: json.userId,
      };
    },
    async call(session, method, url, payload) {
      const headers: Record<string, string> = {};
      if (session) {
        headers.cookie = session.cookie;
        if (method !== 'GET') headers['x-acme-csrf'] = session.csrf;
      }
      const res = await app.inject({
        method,
        url,
        headers,
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
      let json: any = null;
      try {
        json = res.body ? JSON.parse(res.body) : null;
      } catch {
        json = null;
      }
      return { status: res.statusCode, json, body: res.body };
    },
    async openWs(session, runId, afterSequence = 0) {
      const ws: any = await (app as any).injectWS('/ws', { headers: { cookie: session.cookie } });
      const state = {
        events: [] as any[],
        frames: [] as any[],
        closed: null as { code: number } | null,
        close: () => ws.close(),
      };
      ws.on('message', (raw: unknown) => {
        const data = JSON.parse(String(raw));
        state.frames.push(data);
        if (data.type && data.type !== 'CLOCK_SYNC') state.events.push(data);
      });
      ws.on('close', (code: number) => {
        state.closed = { code };
      });
      ws.send(JSON.stringify({ action: 'subscribe', runId, afterSequence }));
      await settle();
      return state;
    },
    async cleanup() {
      await app.close();
      handle.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return h;
}

/** Espera (ate ~200 voltas do laco de eventos) por uma condicao assincrona, sem depender de timers. */
export async function waitFor(condition: () => boolean, rounds = 200): Promise<boolean> {
  for (let i = 0; i < rounds; i += 1) {
    if (condition()) return true;
    await new Promise<void>((r) => setImmediate(r));
  }
  return condition();
}

/** Deixa a entrega de quadros WS e callbacks de I/O pendentes terminarem. */
export async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((r) => setImmediate(r));
}
