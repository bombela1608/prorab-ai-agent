import type { Transaction } from "@/platform/db";
import type { LiveUpdates } from "@/platform/live";
import type { DomainEvent } from "./index";

// A new event wakes the worker through LiveUpdates, so it does not wait for its next look at the table.
// See PILOT-B1 in docs/milestones/pilot/backend.md. Messages can be lost; the worker still reads the table every second.

/** The address of the wake messages. Not a company: LiveUpdates needs one, and this nil UUID belongs to none. */
export const WAKE_TENANT_ID = "00000000-0000-0000-0000-000000000000";
export const WAKE_TOPIC = "outbox_event";

/** Sends the wake of a new event with its transaction, through whichever LiveUpdates adapter is given. It holds only the id. */
export function wakeOnCommit(live: LiveUpdates, tx: Transaction, event: DomainEvent): Promise<void> {
  return live.notifyOnCommit(tx, WAKE_TENANT_ID, WAKE_TOPIC, { type: WAKE_TOPIC, id: event.id });
}

/** Calls `onEvent` when a new event was committed. Returns the function that stops listening. */
export function listenForEvents(live: LiveUpdates, onEvent: () => void): Promise<() => Promise<void>> {
  return live.listen(WAKE_TENANT_ID, WAKE_TOPIC, () => onEvent());
}
