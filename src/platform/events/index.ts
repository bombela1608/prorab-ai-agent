import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { createFakeEventBus } from "./fake";
import type { JobGroup } from "./groups";
import { createPostgresEventBus } from "./postgres";

export { JOB_GROUP_LIMITS, JOB_GROUP_TIME_LIMITS_MS, HandlerTimeoutError, type JobGroup } from "./groups";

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

export interface HandlerOptions {
  /** The group whose places the handler uses. All handlers of one event type are in one group. Default: `default`. */
  group?: JobGroup;
}

export interface StartOptions {
  /** Called after each event whose handlers have ended, with its group, so the caller can fill the free place at once. */
  onFinished?: (group: JobGroup) => void;
  /** Takes events of these groups only, such as the group of a job that just ended. Default: every group. */
  groups?: readonly JobGroup[];
  /** Takes events of this company only, as the build of the demo company does for its copy. Default: every company. */
  tenantId?: string;
}

/**
 * Takes events from commands to their handlers.
 * Delivery is at least once and may be out of order, so handlers accept an event twice.
 */
export interface EventBus {
  /** Records the event in the transaction of the change. It is delivered only if the transaction commits. */
  publish(tx: Transaction, event: DomainEvent): Promise<void>;
  /** Adds a handler for one event type. Throws if another handler put this type in another group, which is a defect. */
  on(type: string, handler: EventHandler, options?: HandlerOptions): void;
  /**
   * Takes waiting events into the free places of their groups and starts their handlers. It does not wait for them.
   * An event whose handler fails is given again later. Returns the number of events started.
   */
  start(now: Date, options?: StartOptions): Promise<number>;
  /** Resolves when every started handler has ended. */
  idle(): Promise<void>;
  /** Starts waiting events and waits for them. Returns the number whose handlers all succeeded. `only` limits it to one company. */
  deliver(now: Date, only?: { tenantId?: string }): Promise<number>;
}

let current: EventBus | undefined;

/**
 * A postgres event bus apart from eventBus(), with job places of its own, for work beside the rounds of the worker,
 * such as the build of the demo company. The caller adds the handlers. Null with the fake adapter, whose one bus in
 * memory holds the events: use eventBus() then.
 */
export function separateEventBus(): EventBus | null {
  return config().EVENTS_ADAPTER === "postgres" ? createPostgresEventBus() : null;
}

/** Returns the event bus that EVENTS_ADAPTER selects. */
export function eventBus(): EventBus {
  if (!current) {
    current = config().EVENTS_ADAPTER === "postgres" ? createPostgresEventBus() : createFakeEventBus();
  }
  return current;
}
