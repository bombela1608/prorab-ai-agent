import { Repeater } from "graphql-yoga";
import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { createFakeLiveUpdates } from "@/platform/live/fake";
import type { LiveUpdates } from "@/platform/live";
import type { MockRecord, Store } from "./store";

// Live changes of the mock (MVP-F7): every change that returns a visit, or an order with visits, tells the open
// calendars of the company through LiveUpdates, as `scheduleChanged` will in MVP-B7. The message carries the id; the
// subscription answers with the visit, and the page loads the rest with a query, so access is checked again.

/** The topic of visits in LiveUpdates. */
export const SCHEDULE_TOPIC = "schedule";

const holder = globalThis as typeof globalThis & { __prorabMockLive?: LiveUpdates };

/** One LiveUpdates for the mock, on globalThis, where the route handler and the pages find the same one. */
export function live(): LiveUpdates {
  holder.__prorabMockLive ??= createFakeLiveUpdates();
  return holder.__prorabMockLive;
}

const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;

/** The ids of the visits in the payload of a change: its visit, or the visits of its order. */
export function changedVisits(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const { appointment, salesOrder } = payload as { appointment?: MockRecord | null; salesOrder?: MockRecord | null };
  if (appointment?.id) return [appointment.id];
  const visits = (salesOrder?.appointments as { id: string }[] | undefined) ?? [];
  return visits.map((visit) => visit.id);
}

/** Tells the open calendars of the company about the visits of a change. */
export function announce(tenantId: string, payload: unknown): void {
  for (const id of changedVisits(payload)) void live().notify(tenantId, SCHEDULE_TOPIC, { type: "appointment", id });
}

/** `scheduleChanged`: each changed visit of the company, or of one location. */
export function liveResolvers(deps: { storeOf: (tenantId: string) => Store }) {
  const subscribe: GraphQLFieldResolver<unknown, GraphQLContext, { locationId?: string | null }> = (_parent, args, context) => {
    const session = allowed(context, "schedule.read");
    const store = deps.storeOf(session.tenantId);
    return new Repeater<MockRecord>(async (push, stop) => {
      const stopListening = await live().listen(session.tenantId, SCHEDULE_TOPIC, (message) => {
        const visit = store.get("Appointment", message.id);
        if (visit && (!args.locationId || idOf(visit.location) === args.locationId)) void push(visit);
      });
      await stop;
      await stopListening();
    });
  };
  return { Subscription: { scheduleChanged: { subscribe, resolve: (visit: MockRecord) => visit } } };
}
