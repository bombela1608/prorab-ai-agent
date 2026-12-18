import type { LiveUpdates } from "@/platform/live";
import { LIVE_CHANNEL, liveEnvelope } from "@/platform/live/postgres";
import type { DomainEvent } from "./index";

// A new event wakes the worker through LiveUpdates, so it does not wait for its next look at the table.
// See PILOT-B1 in docs/milestones/pilot/backend.md. Messages can be lost; the worker still reads the table every second.

/** The address of the wake messages. Not a company: LiveUpdates needs one, and this nil UUID belongs to none. */
export const WAKE_TENANT_ID = "00000000-0000-0000-0000-000000000000";
export const WAKE_TOPIC = "outbox_event";

/** The channel that the `postgres` event bus notifies inside the transaction of an event: PostgreSQL sends it after the commit. */
export { LIVE_CHANNEL };

/** The payload of the wake message, in the envelope of the `postgres` adapter of LiveUpdates. It holds only the id. */
export function wakePayload(event: DomainEvent): string {
  return liveEnvelope(WAKE_TENANT_ID, WAKE_TOPIC, { type: WAKE_TOPIC, id: event.id });
}

/** Calls `onEvent` when a new event was committed. Returns the function that stops listening. */
export function listenForEvents(live: LiveUpdates, onEvent: () => void): Promise<() => Promise<void>> {
  return live.listen(WAKE_TENANT_ID, WAKE_TOPIC, () => onEvent());
}
