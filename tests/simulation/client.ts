/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Cliente HTTP/WebSocket de um "jogador" da simulacao.
 *
 * Fala com a API REAL (Fastify `inject`): login, cookie de sessao, token CSRF e
 * autorizacao se comportam como em producao. Toda requisicao/resposta e
 * registrada num transcript compartilhado, que a checagem de vazamento varre.
 */
import type { FastifyInstance } from 'fastify';

export type Json = any;

export interface CallResult {
  status: number;
  json: Json;
  body: string;
}

export interface TranscriptEntry {
  who: string;
  method: string;
  url: string;
  status: number;
  /** Corpo bruto da resposta (varrido pela checagem de vazamento). */
  body: string;
}

export interface CallOptions {
  /** Corpo bruto (para JSON malformado). Ignora `payload`. */
  raw?: string;
  /** Nao enviar o token CSRF. */
  noCsrf?: boolean;
  /** Nao enviar cookies. */
  noCookie?: boolean;
  headers?: Record<string, string>;
}

export interface WsFrame {
  at: number;
  data: Json;
}

/** Evento de dominio recebido por WebSocket. */
export interface WsEvent {
  eventId: string;
  sequence: number;
  runId: string;
  type: string;
  gameTimeMs: number;
  payload: Json;
}

export class Client {
  cookie = '';
  csrf = '';
  userId = '';
  loggedIn = false;

  /** Eventos de dominio recebidos (sem CLOCK_SYNC), deduplicados por eventId. */
  events: WsEvent[] = [];
  /** Todos os quadros brutos recebidos (inclui erros e CLOCK_SYNC). */
  frames: WsFrame[] = [];
  /** Quadros `{error}` e `resnapshot-required`. */
  wsErrors: Json[] = [];
  resnapshotRequired = false;
  clockSyncs: WsEvent[] = [];
  private ws: any = null;
  private seen = new Set<string>();
  /** Duplicatas de eventId observadas (o cliente real deduplica). */
  duplicateDeliveries = 0;

  constructor(
    /** Getter: o app e recriado quando a simulacao reinicia o servidor. */
    private readonly getApp: () => FastifyInstance,
    readonly label: string,
    private readonly transcript: TranscriptEntry[],
    private readonly now: () => number,
  ) {}

  get lastSequence(): number {
    return this.events.reduce((max, e) => Math.max(max, e.sequence), 0);
  }

  async call(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: Json,
    options: CallOptions = {},
  ): Promise<CallResult> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (!options.noCookie && this.cookie) headers.cookie = this.cookie;
    if (!options.noCsrf && this.csrf && method !== 'GET') headers['x-acme-csrf'] = this.csrf;

    let res;
    if (options.raw !== undefined) {
      headers['content-type'] = 'application/json';
      res = await this.getApp().inject({ method, url, headers, payload: options.raw });
    } else if (payload !== undefined) {
      res = await this.getApp().inject({ method, url, headers, payload });
    } else {
      res = await this.getApp().inject({ method, url, headers });
    }

    const body = res.body;
    let json: Json = null;
    try {
      json = body ? JSON.parse(body) : null;
    } catch {
      json = null;
    }
    this.transcript.push({ who: this.label, method, url, status: res.statusCode, body });
    return { status: res.statusCode, json, body };
  }

  /** Login real. Cada login revoga a sessao anterior do mesmo usuario. */
  async loginAs(login: string, password: string): Promise<CallResult> {
    const res = await this.getApp().inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login, password },
    });
    const body = res.body;
    const json = body ? (JSON.parse(body) as Json) : null;
    this.transcript.push({
      who: this.label,
      method: 'POST',
      url: '/api/auth/login',
      status: res.statusCode,
      body,
    });
    if (res.statusCode === 200) {
      this.cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      this.csrf = json.csrfToken;
      this.userId = json.userId;
      this.loggedIn = true;
    }
    return { status: res.statusCode, json, body };
  }

  // ------------------------------------------------------------------ WebSocket

  /** Abre o WS e assina a run (como o RealtimeClient da UI). */
  async openWs(runId: string, afterSequence = 0): Promise<void> {
    this.closeWs();
    const ws = await (this.getApp() as any).injectWS('/ws', { headers: { cookie: this.cookie } });
    this.ws = ws;
    ws.on('message', (raw: unknown) => this.onFrame(String(raw)));
    ws.send(JSON.stringify({ action: 'subscribe', runId, afterSequence }));
    await flushIo();
  }

  closeWs(): void {
    try {
      this.ws?.close();
    } catch {
      /* ja fechado */
    }
    this.ws = null;
  }

  get wsOpen(): boolean {
    return this.ws !== null;
  }

  /** Envia um quadro cru (para fuzz de mensagens WS). */
  wsSendRaw(text: string): void {
    this.ws?.send(text);
  }

  private onFrame(text: string): void {
    let data: Json;
    try {
      data = JSON.parse(text);
    } catch {
      this.frames.push({ at: this.now(), data: { unparsable: text } });
      return;
    }
    this.frames.push({ at: this.now(), data });
    if (data.error) {
      this.wsErrors.push(data);
      return;
    }
    if (data.action === 'resnapshot-required') {
      this.resnapshotRequired = true;
      this.wsErrors.push(data);
      return;
    }
    if (data.type === 'CLOCK_SYNC') {
      this.clockSyncs.push(data);
      return;
    }
    if (this.seen.has(data.eventId)) {
      this.duplicateDeliveries += 1;
      return;
    }
    this.seen.add(data.eventId);
    this.events.push(data as WsEvent);
  }
}

/** Deixa os callbacks de I/O pendentes (entrega de quadros WS) rodarem. */
export async function flushIo(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
