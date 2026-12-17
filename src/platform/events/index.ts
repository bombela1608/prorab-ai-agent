import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { createFakeEventBus } from "./fake";
import { createPostgresEventBus } from "./postgres";

/** An event as in docs/api/README.md#events. It carries ids and status, not personal data. */
export interface DomainEvent {
  id: string;
  /** `<machine>.<event>`, such as `quote.accepted`. */
  type: string;
  tenantId: string;
  occurredAt: Date;
  entity: { type: string; id: string };
  data: Record<string, unknown>;
}

export type EventHandler = (event: DomainEvent) => Promise<void>;

/**
 * Takes events from commands to their handlers.
 * Delivery is at least once and may be out of order, so handlers accept an event twice.
 */
export interface EventBus {
  /** Records the event in the transaction of the change. It is delivered only if the transaction commits. */
  publish(tx: Transaction, event: DomainEvent): Promise<void>;
  /** Adds a handler for one event type. */
  on(type: string, handler: EventHandler): void;
  /** Gives waiting events to their handlers. An event whose handler fails is given again later. Returns the number delivered. */
  deliver(now: Date): Promise<number>;
}

let current: EventBus | undefined;

/** Returns the event bus that EVENTS_ADAPTER selects. */
export function eventBus(): EventBus {
  if (!current) {
    current = config().EVENTS_ADAPTER === "postgres" ? createPostgresEventBus() : createFakeEventBus();
  }
  return current;
}
