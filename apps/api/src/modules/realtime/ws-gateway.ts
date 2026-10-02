/**
 * Canal WebSocket autenticado (T032) — FR-067, FR-069.
 *
 * - O upgrade e autenticado pelo cookie de sessao (nunca por token na URL).
 * - O cliente NAO escolhe canal livremente: ele pede um `runId` e o servidor
 *   revalida o vinculo real do usuario a cada inscricao.
 * - O socket e apenas de SAIDA para eventos confirmados; comandos de jogo vao
 *   sempre por HTTP (contracts/realtime-events.md).
 */
import type { FastifyInstance } from 'fastify';
import type { AnyDomainEvent } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, HttpError } from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import { ClockService } from '../matches/clock-service.js';
import type { EventPublisher } from './event-publisher.js';
import { SnapshotService } from './snapshot-service.js';

interface ClientMessage {
  action?: string;
  runId?: string;
  afterSequence?: number;
}

export interface WsGatewayDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
  publisher: EventPublisher;
}

/** Revalidacao periodica da sessao de sockets ociosos (que nao recebem eventos). */
const SESSION_RECHECK_MS = 10_000;

export function registerWebSocketGateway(app: FastifyInstance, deps: WsGatewayDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const snapshots = new SnapshotService(deps.handle);
  const clock = new ClockService(deps.handle);

  /** Conexoes vivas por usuario: caem assim que a sessao deixa de valer. */
  const liveByUser = new Map<string, Set<() => void>>();
  deps.sessions.onRevoked((userId) => {
    for (const close of [...(liveByUser.get(userId) ?? [])]) close();
  });

  app.get('/ws', { websocket: true }, (connection, request) => {
    const socket = connection as unknown as {
      send(data: string): void;
      close(code?: number, reason?: string): void;
      on(event: string, cb: (data?: unknown) => void): void;
    };

    const requestLike = {
      headers: request.headers as Record<string, string | string[] | undefined>,
      cookies: (request as unknown as { cookies?: Record<string, string> }).cookies,
    };
    let user;
    try {
      user = guard.requireUser(requestLike);
    } catch {
      socket.close(4401, 'UNAUTHENTICATED');
      return;
    }

    const unsubscribers = new Map<string, () => void>();

    /** Encerra a conexao quando a sessao foi revogada ou a conta desativada. */
    const closeRevoked = (): void => {
      try {
        socket.close(4401, 'SESSION_REVOKED');
      } catch {
        /* conexao ja encerrada */
      }
    };
    const registry = liveByUser.get(user.userId) ?? new Set<() => void>();
    registry.add(closeRevoked);
    liveByUser.set(user.userId, registry);

    /** True se o cookie desta conexao ainda corresponde a uma sessao valida. */
    const stillAuthenticated = (): boolean => {
      try {
        guard.requireUser(requestLike);
        return true;
      } catch {
        return false;
      }
    };

    const sendEvent = (event: AnyDomainEvent): void => {
      // Nunca entrega evento a uma sessao que deixou de valer.
      if (!stillAuthenticated()) {
        closeRevoked();
        return;
      }
      try {
        socket.send(JSON.stringify(event));
      } catch {
        /* conexao ja encerrada */
      }
    };

    // Sockets ociosos tambem caem: uma sessao expirada ou conta desativada nao
    // ficaria conectada so porque nenhum evento esta passando.
    const recheck = setInterval(() => {
      if (!stillAuthenticated()) closeRevoked();
    }, SESSION_RECHECK_MS);
    recheck.unref?.();

    socket.on('message', (raw: unknown) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        socket.send(JSON.stringify({ error: 'INVALID_MESSAGE' }));
        return;
      }

      if (message.action === 'subscribe' && message.runId) {
        try {
          // Revalidacao do vinculo A CADA inscricao — nunca confiada do cliente.
          const { runId, matchId } = guard.authorizeRun(user, message.runId);
          if (unsubscribers.has(runId)) return;

          unsubscribers.set(runId, deps.publisher.subscribe(runId, sendEvent));

          // Replay para fechar a corrida entre snapshot e inscricao.
          const after = message.afterSequence ?? 0;
          if (snapshots.cursorTooOld(runId, after)) {
            socket.send(JSON.stringify({ action: 'resnapshot-required', runId }));
          } else {
            for (const event of snapshots.replayEvents(runId, after)) sendEvent(event);
          }

          // Sincronizacao inicial de relogio.
          socket.send(
            JSON.stringify({
              eventId: 'clock-sync',
              sequence: snapshots.buildSnapshot(runId).sequence,
              runId,
              type: 'CLOCK_SYNC',
              gameTimeMs: clock.gameTimeMs(matchId),
              payload: {
                gameTimeMs: clock.gameTimeMs(matchId),
                serverTimeUtc: new Date().toISOString(),
                matchPaused: clock.status(matchId) === 'PAUSED',
              },
            }),
          );
        } catch (err) {
          const code = err instanceof HttpError ? err.code : 'FORBIDDEN';
          socket.send(JSON.stringify({ error: code, runId: message.runId }));
        }
        return;
      }

      if (message.action === 'unsubscribe' && message.runId) {
        unsubscribers.get(message.runId)?.();
        unsubscribers.delete(message.runId);
      }
    });

    socket.on('close', () => {
      clearInterval(recheck);
      registry.delete(closeRevoked);
      if (registry.size === 0) liveByUser.delete(user.userId);
      for (const off of unsubscribers.values()) off();
      unsubscribers.clear();
    });
  });
}
