import { Repeater } from "graphql-yoga";
import type { EventBus, DomainEvent } from "@/platform/events";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { errorFields, log } from "@/platform/log";
import { liveUpdates } from "@/platform/live";
import { APPOINTMENT, CREATED_EVENT } from "@/platform/transitions";
import { registerPositionHandlers } from "./positions";
import { readAppointment, type Visit } from "./queries";

// scheduleChanged (MVP-B7): every event of a visit tells the open calendars and phones of its company through
// LiveUpdates. The message carries the id only; the subscription reads the visit with the rights of each listener, so
// access is checked again. See "Live updates" in docs/api/README.md.

/** The topic of visits in LiveUpdates. */
export const SCHEDULE_TOPIC = "schedule";

/** The event types of visits: `appointment.created` and one per event of the workflow. */
export const VISIT_EVENT_TYPES: readonly string[] = [...new Set([CREATED_EVENT, ...APPOINTMENT.rows.map((row) => row.event)])].map((event) => `${APPOINTMENT.machine}.${event}`);

/** Tells the listeners of the company that a visit changed. The event is delivered after its change was saved. */
export async function announceVisit(event: DomainEvent): Promise<void> {
  await liveUpdates().notify(event.tenantId, SCHEDULE_TOPIC, { type: APPOINTMENT.machine, id: event.entity.id });
}

/** Called once by the worker. */
export function registerScheduleHandlers(bus: EventBus): void {
  for (const type of VISIT_EVENT_TYPES) bus.on(type, announceVisit);
  registerPositionHandlers(bus);
}

/**
 * The visits that change, of the company or of one location, that this person may see. A visit outside their range,
 * such as one of another specialist, is left out.
 */
export function subscribeScheduleChanged(_parent: unknown, args: { locationId?: string | null }, context: GraphQLContext): AsyncIterable<Visit> {
  const session = allowed(context, "schedule.read");
  return new Repeater<Visit>(async (push, stop) => {
    const stopListening = await liveUpdates().listen(session.tenantId, SCHEDULE_TOPIC, (message) => {
      void readAppointment(session, message.id)
        .then((visit) => {
          if (visit && (!args.locationId || visit.locationId === args.locationId)) void push(visit);
        })
        // Logged, not swallowed, so a subscription that goes silent says why (#734). Ids only.
        .catch((error: unknown) => log.warn("A live update of the schedule could not be read", { tenantId: session.tenantId, id: message.id, ...errorFields(error) }));
    });
    await stop;
    await stopListening();
  });
}
