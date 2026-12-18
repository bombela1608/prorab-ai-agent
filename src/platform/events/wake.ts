import type { LiveUpdates } from "@/platform/live";
import type { DomainEvent } from "./index";

// A new event wakes the worker through LiveUpdates, so it does not wait for its next look at the table.
// See PILOT-B1 in docs/milestones/pilot/backend.md. Messages can be lost; the worker still reads the table every second.

/** The address of the wake messages. Not a company: LiveUpdates needs one, and this nil UUID belongs to none. */
export const WAKE_TENANT_ID = "00000000-0000-0000-0000-000000000000";
export const WAKE_TOPIC = "outbox_event";

/**
 * The channel of the `postgres` adapter of LiveUpdates, in src/platform/live/postgres.ts. The `postgres` event bus
 * notifies it inside the transaction of the event, because PostgreSQL then sends the message only after the commit.
 * The test "wakes a listener of LiveUpdates after the commit" fails if the two differ.
 */
export const LIVE_CHANNEL = "live_updates";

/** The payload of the wake message, in the envelope of the `postgres` adapter of LiveUpdates. It holds only the id. */
export function wakePayload(event: DomainEvent): string {
  return JSON.stringify({ tenantId: WAKE_TENANT_ID, topic: WAKE_TOPIC, message: { type: WAKE_TOPIC, id: event.id } });
}

/** Calls `onEvent` when a new event was committed. Returns the function that stops listening. */
export function listenForEvents(live: LiveUpdates, onEvent: () => void): Promise<() => Promise<void>> {
  return live.listen(WAKE_TENANT_ID, WAKE_TOPIC, () => onEvent());
}
