/**
 * Publicacao de eventos de dominio (T031) — regra nao-negociavel 4.
 *
 * COMMIT-THEN-PUBLISH: os eventos sao gravados em `domain_events` DENTRO da
 * transacao do comando; o broadcast por WebSocket acontece somente DEPOIS do
 * commit. Nunca ha I/O de socket dentro de uma transacao SQLite.
 *
 * A checagem `assertNoForbiddenFields` roda em cada payload antes de sair: um
 * vazamento de gabarito quebra alto em vez de chegar ao cliente.
 */
import type { AnyDomainEvent, DomainEventType } from '@acme/contracts';
import { assertNoForbiddenFields } from '../identity/auth-middleware.js';
import type { PersistedEvent } from '../matches/run-repository.js';

/** Assinante de um canal de run. */
export type RunSubscriber = (event: AnyDomainEvent) => void;

export class EventPublisher {
  private readonly subscribers = new Map<string, Set<RunSubscriber>>();

  /** Inscreve um cliente no canal de uma run JA autorizada pelo servidor. */
  subscribe(runId: string, subscriber: RunSubscriber): () => void {
    const set = this.subscribers.get(runId) ?? new Set<RunSubscriber>();
    set.add(subscriber);
    this.subscribers.set(runId, set);
    return () => {
      set.delete(subscriber);
      if (set.size === 0) this.subscribers.delete(runId);
    };
  }

  subscriberCount(runId: string): number {
    return this.subscribers.get(runId)?.size ?? 0;
  }

  /**
   * Difunde eventos ja comitados para os assinantes da run.
   * Chamar SOMENTE apos o commit da transacao que os gerou.
   */
  publishCommitted(events: readonly PersistedEvent[]): void {
    for (const event of events) {
      // Guardrail de confidencialidade antes de qualquer envio.
      assertNoForbiddenFields(event.payload, `${event.type}.payload`);

      const envelope = {
        eventId: event.eventId,
        sequence: event.sequence,
        runId: event.runId,
        type: event.type as DomainEventType,
        gameTimeMs: event.gameTimeMs,
        payload: event.payload,
      } as AnyDomainEvent;

      for (const subscriber of this.subscribers.get(event.runId) ?? []) {
        try {
          subscriber(envelope);
        } catch {
          // Uma conexao morta nunca derruba o broadcast das demais.
        }
      }
    }
  }
}
