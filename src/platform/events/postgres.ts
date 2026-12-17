import { errorReporter } from "@/platform/error-reporter";
import { log } from "@/platform/log";
import { asSystem } from "@/platform/tenancy";
import type { DomainEvent, EventBus, EventHandler } from "./index";

// The postgres adapter of EventBus: events are rows of outbox_event, written in the transaction of the change and
// delivered by the worker. See MVP-B5 in docs/milestones/mvp/backend.md.

/** Waits before the 2nd, 3rd, ... attempt of a failed event. After the last one the event is marked as failed. */
export const RETRY_DELAYS_MS = [10_000, 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

/** Events taken in one round. Small enough that one round ends quickly. */
export const DELIVERY_BATCH = 50;

/**
 * How long a worker holds the events it took. If it dies in the middle, another worker takes them after this time and
 * runs their handlers again, which every handler allows. Longer than one round of handlers.
 */
export const CLAIM_LEASE_MS = 60_000;

interface OutboxRow {
  id: string;
  tenant_id: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  payload: { occurredAt: string; data: Record<string, unknown> };
  attempts: number;
}

const toEvent = (row: OutboxRow): DomainEvent => ({
  id: row.id,
  type: row.event_type,
  tenantId: row.tenant_id,
  occurredAt: new Date(row.payload.occurredAt),
  entity: { type: row.entity_type, id: row.entity_id },
  data: row.payload.data,
});

export interface PostgresEventBus extends EventBus {
  /** Age in ms of the oldest event that waits, or null when none waits. The worker writes it to the log. */
  oldestWaitingMs(now: Date): Promise<number | null>;
}

export function createPostgresEventBus(): PostgresEventBus {
  const handlers = new Map<string, EventHandler[]>();

  async function settle(row: OutboxRow, now: Date, error: unknown | null) {
    if (error === null) {
      await asSystem((tx) => tx.$executeRaw`update outbox_event set published_at = ${now}, next_attempt_at = null where id = ${row.id}::uuid`);
      return;
    }
    const attempts = row.attempts + 1;
    const message = error instanceof Error ? error.message : String(error);
    if (attempts > RETRY_DELAYS_MS.length) {
      await asSystem(
        (tx) =>
          tx.$executeRaw`update outbox_event set attempts = ${attempts}, failed_at = ${now}, next_attempt_at = null, last_error = ${message} where id = ${row.id}::uuid`,
      );
      errorReporter().report(error, { tenantId: row.tenant_id });
      log.error("Event failed for good", { eventId: row.id, type: row.event_type, attempts });
      return;
    }
    const next = new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]);
    await asSystem(
      (tx) => tx.$executeRaw`update outbox_event set attempts = ${attempts}, next_attempt_at = ${next}, last_error = ${message} where id = ${row.id}::uuid`,
    );
    log.warn("Event handler failed, tried again later", { eventId: row.id, type: row.event_type, attempts, next: next.toISOString() });
  }

  return {
    async publish(tx, event) {
      await tx.outboxEvent.create({
        data: {
          id: event.id,
          tenantId: event.tenantId,
          eventType: event.type,
          entityType: event.entity.type,
          entityId: event.entity.id,
          payload: { occurredAt: event.occurredAt.toISOString(), data: event.data } as object,
        },
      });
    },

    on(type, handler) {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },

    /**
     * Takes waiting events with FOR UPDATE SKIP LOCKED, so several workers never take the same one, and holds them for
     * CLAIM_LEASE_MS. Then runs their handlers outside that transaction. Cost: one claiming update per round, one update
     * per event.
     */
    async deliver(now) {
      const lease = new Date(now.getTime() + CLAIM_LEASE_MS);
      const rows = await asSystem(
        (tx) => tx.$queryRaw<OutboxRow[]>`
          update outbox_event set next_attempt_at = ${lease}
          where id in (
            select id from outbox_event
            where published_at is null and failed_at is null and (next_attempt_at is null or next_attempt_at <= ${now})
            order by created_at
            limit ${DELIVERY_BATCH}
            for update skip locked
          )
          returning id, tenant_id, event_type, entity_type, entity_id, payload, attempts`,
      );
      let delivered = 0;
      for (const row of rows) {
        const event = toEvent(row);
        try {
          for (const handler of handlers.get(row.event_type) ?? []) await handler(event);
          await settle(row, now, null);
          delivered += 1;
        } catch (error) {
          await settle(row, now, error);
        }
      }
      return delivered;
    },

    async oldestWaitingMs(now) {
      const [row] = await asSystem(
        (tx) => tx.$queryRaw<{ created_at: Date | null }[]>`
          select min(created_at) as created_at from outbox_event where published_at is null and failed_at is null`,
      );
      return row?.created_at ? now.getTime() - row.created_at.getTime() : null;
    },
  };
}

/** Starts a failed event again, for `npm run events:retry -- <id>`. Returns false if no failed event has this id. */
export async function retryFailedEvent(id: string): Promise<boolean> {
  const changed = await asSystem(
    (tx) => tx.$executeRaw`
      update outbox_event set failed_at = null, attempts = 0, next_attempt_at = null, last_error = null
      where id = ${id}::uuid and failed_at is not null`,
  );
  return changed > 0;
}
