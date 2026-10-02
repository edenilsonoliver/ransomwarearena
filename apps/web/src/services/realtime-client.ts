/**
 * Cliente de tempo real com reconexao e replay (T065) — FR-067, SC-012.
 *
 * Regras de realtime-events.md implementadas aqui:
 * - o cliente busca `GET /runs/:runId/snapshot` (sequencia S) e assina eventos
 *   com `sequence > S`;
 * - eventos com `eventId`/`sequence` ja vistos sao IGNORADOS — nunca duplicam
 *   som, pontuacao ou efeito visual;
 * - enquanto desconectado, o estado "Reconectando" e exibido e nenhuma mutacao
 *   otimista e confirmada localmente;
 * - a contagem regressiva e animada localmente entre `CLOCK_SYNC`.
 */
import type { AnyDomainEvent, RunSnapshot } from '@acme/contracts';
import { ApiError, apiClient } from './api-client.js';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface RealtimeHandlers {
  onSnapshot(snapshot: RunSnapshot): void;
  onEvent(event: AnyDomainEvent): void;
  onConnectionState(state: ConnectionState): void;
  /**
   * A sessao deixou de valer (login em outro lugar, conta desativada, logout):
   * reconectar nao adianta. O cliente para de tentar e avisa a interface.
   */
  onSessionEnded?(): void;
}

const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 5000;

export class RealtimeClient {
  private socket: WebSocket | null = null;
  private lastSequence = 0;
  /** Deduplicacao por sequencia e por eventId (dupla garantia). */
  private readonly seenEventIds = new Set<string>();
  private attempt = 0;
  private closedByUser = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly runId: string,
    private readonly handlers: RealtimeHandlers,
  ) {}

  async connect(): Promise<void> {
    this.closedByUser = false;
    this.handlers.onConnectionState(this.attempt === 0 ? 'connecting' : 'reconnecting');

    // 1. Snapshot autorizado primeiro: e a fonte de verdade do estado.
    try {
      const snapshot = await apiClient.snapshot(this.runId);
      this.lastSequence = snapshot.sequence;
      this.handlers.onSnapshot(snapshot);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.endSession();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    // 2. Assina eventos posteriores ao snapshot.
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.handlers.onConnectionState('connected');
      socket.send(
        JSON.stringify({
          action: 'subscribe',
          runId: this.runId,
          afterSequence: this.lastSequence,
        }),
      );
    };

    socket.onmessage = (raw) => {
      let message: unknown;
      try {
        message = JSON.parse(String(raw.data));
      } catch {
        return;
      }

      // O servidor pode exigir um novo snapshot se o cursor for antigo demais.
      if ((message as { action?: string }).action === 'resnapshot-required') {
        void this.resync();
        return;
      }
      if ((message as { error?: string }).error) return;

      const event = message as AnyDomainEvent;
      if (!event.type) return;

      // Deduplicacao: evento ja aplicado nunca produz efeito de novo.
      if (event.eventId && this.seenEventIds.has(event.eventId)) return;
      if (event.sequence && event.sequence <= this.lastSequence && event.type !== 'CLOCK_SYNC') {
        return;
      }

      if (event.eventId) this.seenEventIds.add(event.eventId);
      if (event.sequence > this.lastSequence) this.lastSequence = event.sequence;
      this.handlers.onEvent(event);
    };

    socket.onclose = (event) => {
      this.socket = null;
      // 4401: o servidor derrubou a conexao porque a sessao nao vale mais.
      if (event.code === 4401 && !this.closedByUser) {
        this.endSession();
        return;
      }
      if (!this.closedByUser) this.scheduleReconnect();
      else this.handlers.onConnectionState('closed');
    };

    socket.onerror = () => {
      // `onclose` cuida da reconexao; aqui apenas sinalizamos o estado.
      if (!this.closedByUser) this.handlers.onConnectionState('reconnecting');
    };
  }

  /** Rebusca o snapshot e reassina (usado quando o cursor expirou). */
  private async resync(): Promise<void> {
    const snapshot = await apiClient.snapshot(this.runId);
    this.lastSequence = snapshot.sequence;
    this.handlers.onSnapshot(snapshot);
    this.socket?.send(
      JSON.stringify({ action: 'subscribe', runId: this.runId, afterSequence: this.lastSequence }),
    );
  }

  private endSession(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.handlers.onConnectionState('closed');
    this.handlers.onSessionEnded?.();
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer) return;
    this.handlers.onConnectionState('reconnecting');
    this.attempt += 1;
    // Backoff exponencial limitado, para nao martelar o servidor.
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** (this.attempt - 1), RECONNECT_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.handlers.onConnectionState('closed');
  }
}
