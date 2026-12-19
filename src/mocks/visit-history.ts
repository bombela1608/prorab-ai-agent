import { newId } from "@/platform/ids";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";

// The changes of visits in the mock, which the history of their order shows, as src/modules/orders does (#254).

const changesOf = (store: Store) => store.singleton("visits:history", () => new Map<string, MockRecord[]>()) as Map<string, MockRecord[]>;

/** Remembers a change of a visit: a step, a move, another employee or a cancel. */
export function rememberVisitChange(store: Store, visit: MockRecord, from: string, event: string, to: string, actor: MockActor, reason: string | null = null): void {
  const list = changesOf(store).get(visit.id) ?? [];
  list.unshift({
    __typename: "Transition",
    id: newId(),
    subjectType: "APPOINTMENT",
    from: from.toLowerCase(),
    event,
    to: to.toLowerCase(),
    actor: { __typename: "Actor", ...actor },
    reason,
    occurredAt: new Date().toISOString(),
  } as MockRecord);
  changesOf(store).set(visit.id, list);
}

/** The changes of the visits of an order, newest first. */
export function orderHistoryOf(store: Store, order: MockRecord): MockRecord[] {
  const visitIds = ((order.appointments ?? []) as { id: string }[]).map((entry) => entry.id);
  return visitIds.flatMap((id) => changesOf(store).get(id) ?? []).sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)));
}
