import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { isTimeOffKind } from "@/modules/schedule/rules";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { minutesInDay, openHours, type BusinessHours } from "@/ui/calendar-layout";
import { nextWeekday, OPEN_VISITS } from "./orders";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";
import { rememberVisitChange } from "./visit-history";

// The mock of the calendar (MVP-F7): visits of a period, time off, and moving, giving and reporting the steps of a
// visit, with the rules of MVP-B7 that a person meets there. See docs/milestones/mvp/backend.md#mvp-b7-booking.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** What the schedule mock takes from api.ts, so the two files do not import each other. */
export interface ScheduleDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  /** The next status of a record for an event of its workflow, or null if the event is not allowed. */
  transitionTo: (record: MockRecord, event: string) => string | null;
  /** The employee of a person whose range of the permission is "own", or undefined for every employee. */
  ownEmployeeId?: (context: GraphQLContext, permission: string) => string | null | undefined;
  /** Who acts, for the history of the order of a visit. */
  actorOf: (context: GraphQLContext) => MockActor;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A start this long ago still counts as now. See MVP-B7. */
const PAST_START_MINUTES = 15;
/** A step may be reported this far ahead, and counts as now. See MVP-B7. */
const STEP_AHEAD_MINUTES = 5;
/** A step may be reported this long after it happened. See MVP-B7. */
const STEP_LATE_HOURS = 24;
/** Visits that can be moved or given to others. See MVP-B7. */
const MOVABLE = ["SCHEDULED", "EN_ROUTE"];

const ref = (type: string, id: string) => ({ __ref: type, id });
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const nowIso = () => new Date().toISOString();
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const bump = (record: MockRecord, fields: Record<string, unknown>) => Object.assign(record, fields, { version: Number(record.version) + 1, updatedAt: nowIso() });

/**
 * The time off of alpha: Lee is sick tomorrow, over his held visit, Dina has a week of vacation in two weeks, and Alex
 * Cruz leaves at 15:00 on the next weekday, the day of the visits for the calendar.
 */
export function alphaTimeOff(input: { employees: { id: string; fullName: string }[]; zone: string }): MockRecord[] {
  const today = dateInZone(new Date(), input.zone);
  const day = (offset: number) => new Date(Date.parse(`${today}T12:00:00Z`) + offset * 24 * HOUR_MS).toISOString().slice(0, 10);
  const person = (name: string) => input.employees.find((employee) => employee.fullName === name)!;
  const entry = (name: string, kind: string, from: number, to: number, hours = { from: "00:00", to: "00:00" }) => ({
    __typename: "TimeOff",
    id: newId(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    version: 1,
    employee: ref("Employee", person(name).id),
    kind,
    startsAt: zonedToUtc(day(from), hours.from, input.zone).toISOString(),
    endsAt: zonedToUtc(hours.to === "00:00" ? day(to + 1) : day(to), hours.to, input.zone).toISOString(),
    approvedBy: null,
  });
  const weekday = nextWeekday(today);
  return [entry("Lee Chan", "sick", 1, 1), entry("Dina Roy", "vacation", 14, 20), entry("Alex Cruz", "other", weekday, weekday, { from: "15:00", to: "18:00" })];
}

export function scheduleResolvers(deps: ScheduleDeps) {
  const inPeriod = (record: Record<string, unknown>, period: { from: Date | string; to: Date | string }) =>
    Date.parse(String(record.startsAt)) < new Date(period.to).getTime() && new Date(period.from).getTime() < Date.parse(String(record.endsAt));

  /** The reason an employee cannot do a visit at a time, or null if they can. */
  function busy(store: Store, employeeId: string, startsAt: string, endsAt: string, visitId: string) {
    const employee = store.get("Employee", employeeId);
    if (!employee) return error("NOT_FOUND", null, "No employee has this id.", ["employeeIds"]);
    if (typeof employee.leftOn === "string" && employee.leftOn < startsAt.slice(0, 10)) return error("GUARD_FAILED", "employee_left", "The employee has left the company.");
    if (store.all("TimeOff").some((entry) => idOf(entry.employee) === employeeId && inPeriod(entry, { from: startsAt, to: endsAt }))) {
      return error("GUARD_FAILED", "time_off", "The employee has time off then.");
    }
    const taken = store
      .all("Appointment")
      .some(
        (visit) =>
          visit.id !== visitId &&
          OPEN_VISITS.includes(String(visit.status)) &&
          (visit.assignees as { id: string }[]).some((entry) => entry.id === employeeId) &&
          inPeriod(visit, { from: startsAt, to: endsAt }),
      );
    return taken ? error("CONFLICT", "time_taken", "Someone on the team is not free at this time.") : null;
  }

  /** The reason a visit cannot be at a time with these employees, or null. */
  function refusal(store: Store, visit: MockRecord, startsAt: string, endsAt: string, employeeIds: string[]) {
    if (employeeIds.length === 0) return error("VALIDATION", "required", "Choose who comes.", ["employeeIds"]);
    if (Date.parse(endsAt) <= Date.parse(startsAt)) return error("VALIDATION", "invalid", "The end is before the start.", ["endsAt"]);
    const location = store.get("Location", idOf(visit.location) ?? "") ?? store.all("Location")[0];
    const zone = String(location.timeZone);
    const date = dateInZone(new Date(startsAt), zone);
    const from = minutesInDay(startsAt, date, zone);
    const to = minutesInDay(endsAt, date, zone);
    if (!openHours(location.businessHours as BusinessHours, date).some((open) => open.from <= from && to <= open.to)) {
      return error("GUARD_FAILED", "outside_hours", "This time is outside the opening hours.");
    }
    for (const employeeId of employeeIds) {
      const reason = busy(store, employeeId, startsAt, endsAt, visit.id);
      if (reason) return reason;
    }
    return null;
  }

  function load(context: GraphQLContext, args: Args, permission: string) {
    const session = allowed(context, permission);
    const store = deps.storeOf(session.tenantId);
    const visit = store.get("Appointment", String(args.id));
    // A specialist reaches only visits of their own employee: one given to someone else is unknown to them.
    const own = deps.ownEmployeeId?.(context, permission);
    const reachable = visit && (own === undefined || (visit.assignees as { id: string }[]).some((entry) => entry.id === own));
    if (!visit || !reachable) return { refused: { appointment: null, errors: [error("NOT_FOUND", null, "No visit has this id.", ["id"])] } };
    if (typeof args.version === "number" && args.version !== visit.version) {
      return { refused: { appointment: visit, errors: [error("CONFLICT", "version_old", "The visit was changed in the meantime.")] } };
    }
    return { store, visit };
  }

  /** A step of a visit reported by the employee or the office, with the time it happened. */
  function step(event: string, check?: (visit: MockRecord, args: Args) => ReturnType<typeof error> | null): Resolver {
    return (_parent, args, context) => {
      const loaded = load(context, args, "work.perform");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      const occurred = Date.parse(String(args.occurredAt));
      if (occurred > Date.now() + STEP_AHEAD_MINUTES * MINUTE_MS)
        return { appointment: visit, errors: [error("VALIDATION", "time_future", "This time is in the future.", ["occurredAt"])] };
      if (occurred < Date.now() - STEP_LATE_HOURS * HOUR_MS)
        return { appointment: visit, errors: [error("VALIDATION", "time_too_old", "This time is too long ago.", ["occurredAt"])] };
      const next = deps.transitionTo(visit, event);
      if (!next)
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `The event ${event} is not allowed in the status ${String(visit.status).toLowerCase()}.`)] };
      const refused = check?.(visit, args);
      if (refused) return { appointment: visit, errors: [refused] };
      rememberVisitChange(store, visit, String(visit.status), event, next, deps.actorOf(context), event === "return_needed" || event === "customer_absent" ? String(args.reason ?? "") : null);
      bump(visit, { status: next });
      const order = store.get("SalesOrder", idOf(visit.order) ?? "");
      if (order && event === "started" && order.status === "CONFIRMED") bump(order, { status: "IN_PROGRESS" });
      if (order && event === "finished" && order.status === "IN_PROGRESS") {
        const others = (order.appointments as { id: string }[]).map((entry) => store.get("Appointment", entry.id)).filter((other) => other && other.id !== visit.id);
        if (!others.some((other) => OPEN_VISITS.includes(String(other!.status)) || other!.status === "INCOMPLETE")) bump(order, { status: "COMPLETED" });
      }
      return { appointment: visit, errors: [] };
    };
  }

  const reasonGiven = (_visit: MockRecord, args: Args) => (String(args.reason ?? "").trim() ? null : error("VALIDATION", "required", "Give the reason.", ["reason"]));

  const Query: Record<string, Resolver> = {
    appointments: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const period = args.period as { from: Date | string; to: Date | string };
      const statuses = (args.status as string[] | null | undefined) ?? null;
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? null;
      const visits = deps
        .storeOf(session.tenantId)
        .all("Appointment")
        .filter(
          (visit) =>
            inPeriod(visit, period) &&
            (!args.locationId || idOf(visit.location) === args.locationId) &&
            (!statuses || statuses.includes(String(visit.status))) &&
            (!employeeIds || (visit.assignees as { id: string }[]).some((entry) => employeeIds.includes(entry.id))),
        )
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)) || a.id.localeCompare(b.id));
      return deps.connection("AppointmentConnection", visits, args);
    },
    timeOff: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const period = args.period as { from: Date | string; to: Date | string };
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? null;
      return deps
        .storeOf(session.tenantId)
        .all("TimeOff")
        .filter((entry) => inPeriod(entry, period) && (!employeeIds || employeeIds.includes(idOf(entry.employee) ?? "")))
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)));
    },
  };

  const Mutation: Record<string, Resolver> = {
    appointmentReschedule: (_parent, args, context) => {
      const loaded = load(context, args, "schedule.manage");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      if (!MOVABLE.includes(String(visit.status))) {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be moved.`)] };
      }
      const startsAt = new Date(String(args.startsAt)).toISOString();
      const endsAt = new Date(String(args.endsAt)).toISOString();
      if (Date.parse(startsAt) < Date.now() - PAST_START_MINUTES * MINUTE_MS)
        return { appointment: visit, errors: [error("GUARD_FAILED", "time_past", "This time is in the past.")] };
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? (visit.assignees as { id: string }[]).map((entry) => entry.id);
      const refused = refusal(store, visit, startsAt, endsAt, employeeIds);
      if (refused) return { appointment: visit, errors: [refused] };
      rememberVisitChange(store, visit, String(visit.status), "rescheduled", "SCHEDULED", deps.actorOf(context));
      bump(visit, { status: "SCHEDULED", startsAt, endsAt, assignees: employeeIds.map((id) => ref("Employee", id)) });
      return { appointment: visit, errors: [] };
    },
    appointmentReassign: (_parent, args, context) => {
      const loaded = load(context, args, "schedule.manage");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      if (visit.status !== "SCHEDULED") {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be given to others.`)] };
      }
      const employeeIds = args.employeeIds as string[];
      const refused = refusal(store, visit, String(visit.startsAt), String(visit.endsAt), employeeIds);
      if (refused) return { appointment: visit, errors: [refused] };
      rememberVisitChange(store, visit, String(visit.status), "reassigned", String(visit.status), deps.actorOf(context));
      bump(visit, { assignees: employeeIds.map((id) => ref("Employee", id)) });
      return { appointment: visit, errors: [] };
    },
    appointmentCancel: (_parent, args, context) => {
      const loaded = load(context, args, "schedule.manage");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      if (!deps.transitionTo(visit, "cancelled")) {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be cancelled.`)] };
      }
      const refused = reasonGiven(visit, args);
      if (refused) return { appointment: visit, errors: [refused] };
      rememberVisitChange(store, visit, String(visit.status), "cancelled", "CANCELLED", deps.actorOf(context), String(args.reason ?? ""));
      bump(visit, { status: "CANCELLED", holdExpiresAt: null });
      return { appointment: visit, errors: [] };
    },
    timeOffSave: (_parent, args, context) => {
      const session = allowed(context, "shift.manage");
      const store = deps.storeOf(session.tenantId);
      const current = typeof args.id === "string" ? store.get("TimeOff", args.id) : null;
      if (typeof args.id === "string" && !current) return { timeOff: null, errors: [error("NOT_FOUND", null, "No time off has this id.", ["id"])] };
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { timeOff: current, errors: [error("CONFLICT", "version_old", "The time off was changed in the meantime.")] };
      }
      if (!store.get("Employee", String(args.employeeId))) return { timeOff: current, errors: [error("NOT_FOUND", null, "No employee has this id.", ["employeeId"])] };
      if (!isTimeOffKind(args.kind)) return { timeOff: current, errors: [error("VALIDATION", "invalid", "This kind of time off does not exist.", ["kind"])] };
      const startsAt = new Date(String(args.startsAt)).toISOString();
      const endsAt = new Date(String(args.endsAt)).toISOString();
      if (Date.parse(endsAt) <= Date.parse(startsAt)) return { timeOff: current, errors: [error("VALIDATION", "invalid", "The end is before the start.", ["endsAt"])] };
      // Time off can be saved over visits: they stay, and the calendar marks them (MVP-B7).
      const fields = { employee: ref("Employee", String(args.employeeId)), kind: args.kind, startsAt, endsAt };
      if (current) return { timeOff: bump(current, fields), errors: [] };
      const created = store.put({ __typename: "TimeOff", id: newId(), createdAt: nowIso(), updatedAt: nowIso(), version: 1, approvedBy: null, ...fields });
      return { timeOff: created, errors: [] };
    },
    timeOffDelete: (_parent, args, context) => {
      const session = allowed(context, "shift.manage");
      const store = deps.storeOf(session.tenantId);
      if (!store.get("TimeOff", String(args.id))) return { deletedId: null, errors: [error("NOT_FOUND", null, "No time off has this id.", ["id"])] };
      store.remove("TimeOff", String(args.id));
      return { deletedId: args.id, errors: [] };
    },
    appointmentDepart: step("departed", (visit) => (visit.kind === "ON_SITE" ? null : error("GUARD_FAILED", null, "Only a visit at an address has this step."))),
    appointmentArrive: step("arrived"),
    appointmentStart: step("started"),
    appointmentFinish: step("finished"),
    appointmentReturnNeeded: step("return_needed", reasonGiven),
    appointmentCustomerAbsent: step("customer_absent", (visit, args) =>
      Date.parse(String(visit.startsAt)) > Date.parse(String(args.occurredAt))
        ? error("GUARD_FAILED", "too_early", "The customer cannot be marked absent before the visit starts.")
        : reasonGiven(visit, args),
    ),
  };

  return { Query, Mutation };
}
