import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { afterLastDay } from "@/modules/schedule/free-time";
import { HIDDEN_TIME_OFF_KIND, isTimeOffKind, LIST_PERIOD_MAX_DAYS, TIME_OFF_KIND_PERMISSION, VISIT_TEXT_MAX } from "@/modules/schedule/rules";
import { AppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { minutesInDay, openHours, type BusinessHours } from "@/ui/calendar-layout";
import { nextWeekday, OPEN_VISITS } from "./orders";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";
import { skillRefusal, travelRefusal } from "./conflicts";
import { rememberVisitChange } from "./visit-history";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/units";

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
  /** The locations the person is limited to, or null for every location (#182). */
  locationIdsOf?: (context: GraphQLContext) => readonly string[] | null;
  /** Who acts, for the history of the order of a visit. */
  actorOf: (context: GraphQLContext) => MockActor;
}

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
    startsAt: zonedToUtcOrThrow(day(from), hours.from, input.zone).toISOString(),
    endsAt: zonedToUtcOrThrow(hours.to === "00:00" ? day(to + 1) : day(to), hours.to, input.zone).toISOString(),
    approvedBy: null,
  });
  const weekday = nextWeekday(today);
  return [entry("Lee Chan", "sick", 1, 1), entry("Dina Roy", "vacation", 14, 20), entry("Alex Cruz", "other", weekday, weekday, { from: "15:00", to: "18:00" })];
}

export function scheduleResolvers(deps: ScheduleDeps) {
  const inPeriod = (record: Record<string, unknown>, period: { from: Date | string; to: Date | string }) =>
    Date.parse(String(record.startsAt)) < new Date(period.to).getTime() && new Date(period.from).getTime() < Date.parse(String(record.endsAt));

  const isAway = (entry: MockRecord) => entry.decision !== "rejected";

  /**
   * The reason employees cannot do a visit at a time, or null if they can, in the order of the server: unknown, left,
   * outside the opening hours, time off, and last a time that is taken.
   */
  function refusal(store: Store, visit: MockRecord, startsAt: string, endsAt: string, employeeIds: string[]) {
    const employees = employeeIds.map((employeeId) => store.get("Employee", employeeId));
    // As the server, with its field: an employee named twice or unknown is a field error, so an id reveals nothing.
    if (new Set(employeeIds).size !== employeeIds.length) return error("VALIDATION", "invalid", "An employee is chosen twice.", ["input", "employeeIds"]);
    if (employees.some((employee) => !employee)) return error("VALIDATION", "invalid", "An employee does not exist.", ["input", "employeeIds"]);
    const location = store.get("Location", idOf(visit.location) ?? "") ?? store.all("Location")[0];
    const zone = String(location.timeZone);
    // As the server: the whole visit within the last day, in the zone of the location.
    if (employees.some((employee) => typeof employee!.leftOn === "string" && Date.parse(endsAt) > afterLastDay(new Date(`${employee!.leftOn}T00:00:00Z`), zone).getTime()))
      return error("GUARD_FAILED", "employee_left", "The employee has left the company.");
    const date = dateInZone(new Date(startsAt), zone);
    const from = minutesInDay(startsAt, date, zone);
    const to = minutesInDay(endsAt, date, zone);
    if (!openHours(location.businessHours as BusinessHours, date).some((open) => open.from <= from && to <= open.to)) {
      return error("GUARD_FAILED", "outside_hours", "This time is outside the opening hours.");
    }
    const period = { from: startsAt, to: endsAt };
    if (store.all("TimeOff").some((entry) => isAway(entry) && employeeIds.includes(idOf(entry.employee) ?? "") && inPeriod(entry, period))) {
      return error("GUARD_FAILED", "time_off", "The employee has time off then.");
    }
    // As the server (PILOT-B6): then the skills of the services of the order, then the time to travel.
    const lacking = skillRefusal(store, idOf(visit.order), employeeIds);
    if (lacking) return lacking;
    const planned = { id: visit.id, kind: String(visit.kind), addressId: idOf(visit.address), locationId: location.id, startsAt: Date.parse(startsAt), endsAt: Date.parse(endsAt) };
    const travel = travelRefusal(store, planned, employeeIds);
    if (travel) return travel;
    const taken = store
      .all("Appointment")
      .some(
        (other) =>
          other.id !== visit.id &&
          OPEN_VISITS.includes(String(other.status)) &&
          (other.assignees as { id: string }[]).some((entry) => employeeIds.includes(entry.id)) &&
          inPeriod(other, period),
      );
    return taken ? error("CONFLICT", "time_taken", "Someone on the team is not free at this time.") : null;
  }

  /** The reason or note of a step: a reason is needed, and neither may be longer than on the server. */
  function textProblem(text: "none" | "note" | "reason", args: Args) {
    if (text === "none") return null;
    const words = String(args[text] ?? "").trim();
    if (text === "reason" && !words) return error("VALIDATION", "required", "Enter the reason.", ["reason"]);
    return words.length > VISIT_TEXT_MAX ? error("VALIDATION", "too_long", "This is too long.", [text]) : null;
  }

  /** As `visitsInRange` on the server: the own employee's visits for "own", and only visits at the person's locations. */
  function inReach(context: GraphQLContext, visit: MockRecord, own: string | null | undefined) {
    const locationIds = deps.locationIdsOf?.(context) ?? null;
    return (
      (own === undefined || (visit.assignees as { id: string }[]).some((entry) => entry.id === own)) &&
      (locationIds === null || locationIds.includes(idOf(visit.location) ?? ""))
    );
  }

  function load(context: GraphQLContext, args: Args, permission: string) {
    const session = allowed(context, permission);
    const store = deps.storeOf(session.tenantId);
    const visit = store.get("Appointment", String(args.id));
    // A specialist reaches only visits of their own employee: one given to someone else is unknown to them.
    const own = deps.ownEmployeeId?.(context, permission);
    const reachable = visit && inReach(context, visit, own);
    if (!visit || !reachable) return { refused: { appointment: null, errors: [error("NOT_FOUND", null, "No visit has this id.", ["id"])] } };
    if (typeof args.version === "number" && args.version !== visit.version) {
      return { refused: { appointment: visit, errors: [error("CONFLICT", "version_old", "The visit was changed in the meantime.")] } };
    }
    return { store, visit };
  }

  /**
   * When a visit is finished, no other visit of its order is open, and every visit that needed a return has a finished
   * follow-up, the order is completed, as on the server (MVP-B7).
   */
  function completeOrder(store: Store, order: MockRecord) {
    const visits = (order.appointments as { id: string }[]).map((entry) => store.get("Appointment", entry.id)).filter((visit) => visit !== null && visit !== undefined);
    if (visits.some((visit) => OPEN_VISITS.includes(String(visit.status)))) return;
    const returned = visits.filter((visit) => visit.status === "INCOMPLETE");
    if (returned.some((visit) => !visits.some((other) => idOf(other.followUpOf) === visit.id && other.status === "COMPLETED"))) return;
    bump(order, { status: "COMPLETED", completedAt: nowIso() });
  }

  /**
   * A step of a visit reported by the employee or the office, with the time it happened. The checks run in the order of
   * the server: the time, the reason or note, the visit, its own rule, and last the status.
   */
  function step(event: string, text: "none" | "note" | "reason", check?: (visit: MockRecord, args: Args) => ReturnType<typeof error> | null): Resolver {
    return (_parent, args, context) => {
      const occurred = Date.parse(String(args.occurredAt));
      if (occurred > Date.now() + STEP_AHEAD_MINUTES * MINUTE_MS) return { appointment: null, errors: [error("VALIDATION", "time_future", "This time is in the future.", ["occurredAt"])] };
      if (occurred < Date.now() - STEP_LATE_HOURS * HOUR_MS) return { appointment: null, errors: [{ ...error("VALIDATION", "time_too_old", "This time is too long ago.", ["occurredAt"]), details: { hours: STEP_LATE_HOURS } }] };
      const wrongText = textProblem(text, args);
      if (wrongText) return { appointment: null, errors: [wrongText] };
      const loaded = load(context, args, "work.perform");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      const refused = check?.(visit, args);
      if (refused) return { appointment: visit, errors: [refused] };
      const next = deps.transitionTo(visit, event);
      if (!next)
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `The event ${event} is not allowed in the status ${String(visit.status).toLowerCase()}.`)] };
      rememberVisitChange(store, visit, String(visit.status), event, next, deps.actorOf(context), event === "return_needed" || event === "customer_absent" ? String(args.reason ?? "") : null);
      bump(visit, { status: next });
      const order = store.get("SalesOrder", idOf(visit.order) ?? "");
      if (order && event === "started" && order.status === "CONFIRMED") bump(order, { status: "IN_PROGRESS" });
      if (order && event === "finished" && order.status === "IN_PROGRESS") completeOrder(store, order);
      return { appointment: visit, errors: [] };
    };
  }

  const Query: Record<string, Resolver> = {
    appointments: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const period = args.period as { from: Date | string; to: Date | string };
      // As the server: a reader whose range is "own" sees only the visits of their own employee.
      const own = deps.ownEmployeeId?.(context, "schedule.read");
      const statuses = (args.status as string[] | null | undefined) ?? null;
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? null;
      const visits = deps
        .storeOf(session.tenantId)
        .all("Appointment")
        .filter(
          (visit) =>
            inReach(context, visit, own) &&
            inPeriod(visit, period) &&
            (!args.locationId || idOf(visit.location) === args.locationId) &&
            (!statuses || statuses.includes(String(visit.status))) &&
            (!employeeIds || (visit.assignees as { id: string }[]).some((entry) => employeeIds.includes(entry.id))),
        )
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)) || a.id.localeCompare(b.id));
      return deps.connection("AppointmentConnection", visits, args);
    },
    // As the server: a visit out of the reader's range is unknown to them.
    appointment: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const visit = deps.storeOf(session.tenantId).get("Appointment", String(args.id));
      return visit && inReach(context, visit, deps.ownEmployeeId?.(context, "schedule.read")) ? visit : null;
    },
    timeOff: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const period = args.period as { from: Date | string; to: Date | string };
      if (new Date(period.to).getTime() - new Date(period.from).getTime() > LIST_PERIOD_MAX_DAYS * DAY_MS) {
        throw new AppError("VALIDATION", `The period is longer than ${LIST_PERIOD_MAX_DAYS} days.`);
      }
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? null;
      const own = deps.ownEmployeeId?.(context, "schedule.read");
      // The kind, such as sick leave, shows only for employees in the range of shift.manage; others see "absent".
      const managing = session.can(TIME_OFF_KIND_PERMISSION);
      const ownManaged = managing ? deps.ownEmployeeId?.(context, TIME_OFF_KIND_PERMISSION) : undefined;
      const managed = (employeeId: string | null) => managing && (ownManaged === undefined || employeeId === ownManaged);
      return deps
        .storeOf(session.tenantId)
        .all("TimeOff")
        .filter(
          (entry) =>
            isAway(entry) &&
            inPeriod(entry, period) &&
            (own === undefined || idOf(entry.employee) === own) &&
            (!employeeIds || employeeIds.includes(idOf(entry.employee) ?? "")),
        )
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)) || a.id.localeCompare(b.id))
        .map((entry) => (managed(idOf(entry.employee)) ? entry : { ...entry, kind: HIDDEN_TIME_OFF_KIND }));
    },
  };

  const Mutation: Record<string, Resolver> = {
    appointmentReschedule: (_parent, args, context) => {
      const loaded = load(context, args, "schedule.manage");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      const startsAt = new Date(String(args.startsAt)).toISOString();
      const endsAt = new Date(String(args.endsAt)).toISOString();
      // The order of the server: the times, the employees, the status, and then whether the employees can come.
      if (Date.parse(endsAt) <= Date.parse(startsAt)) return { appointment: visit, errors: [error("VALIDATION", "invalid", "The end is before the start.", ["endsAt"])] };
      if (Date.parse(startsAt) < Date.now() - PAST_START_MINUTES * MINUTE_MS)
        return { appointment: visit, errors: [error("GUARD_FAILED", "time_past", "This time is in the past.")] };
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? (visit.assignees as { id: string }[]).map((entry) => entry.id);
      if (employeeIds.length === 0) return { appointment: visit, errors: [error("VALIDATION", "required", "Choose who comes.", ["employeeIds"])] };
      if (!MOVABLE.includes(String(visit.status))) {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be moved.`)] };
      }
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
      const employeeIds = args.employeeIds as string[];
      if (employeeIds.length === 0) return { appointment: visit, errors: [error("VALIDATION", "required", "Choose who comes.", ["employeeIds"])] };
      if (visit.status !== "SCHEDULED") {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be given to others.`)] };
      }
      const refused = refusal(store, visit, String(visit.startsAt), String(visit.endsAt), employeeIds);
      if (refused) return { appointment: visit, errors: [refused] };
      rememberVisitChange(store, visit, String(visit.status), "reassigned", String(visit.status), deps.actorOf(context));
      bump(visit, { assignees: employeeIds.map((id) => ref("Employee", id)) });
      return { appointment: visit, errors: [] };
    },
    appointmentCancel: (_parent, args, context) => {
      // As the server: the reason is checked before the visit is looked up.
      const wrongReason = textProblem("reason", args);
      if (wrongReason) return { appointment: null, errors: [wrongReason] };
      const loaded = load(context, args, "schedule.manage");
      if (loaded.refused) return loaded.refused;
      const { store, visit } = loaded;
      if (!deps.transitionTo(visit, "cancelled")) {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, `A visit in the status ${String(visit.status).toLowerCase()} cannot be cancelled.`)] };
      }
      rememberVisitChange(store, visit, String(visit.status), "cancelled", "CANCELLED", deps.actorOf(context), String(args.reason ?? ""));
      bump(visit, { status: "CANCELLED", holdExpiresAt: null });
      return { appointment: visit, errors: [] };
    },
    timeOffSave: (_parent, args, context) => {
      const session = allowed(context, "shift.manage");
      const store = deps.storeOf(session.tenantId);
      const current = typeof args.id === "string" ? store.get("TimeOff", args.id) : null;
      // The order of the server: the kind, the times, the employee, and then the time off itself.
      if (!isTimeOffKind(args.kind)) return { timeOff: current, errors: [error("VALIDATION", "invalid", "This kind of time off does not exist.", ["kind"])] };
      const startsAt = new Date(String(args.startsAt)).toISOString();
      const endsAt = new Date(String(args.endsAt)).toISOString();
      if (Date.parse(endsAt) <= Date.parse(startsAt)) return { timeOff: current, errors: [error("VALIDATION", "invalid", "The end is before the start.", ["endsAt"])] };
      if (!store.get("Employee", String(args.employeeId))) return { timeOff: current, errors: [error("VALIDATION", "invalid", "The employee does not exist.", ["employeeId"])] };
      if (typeof args.id === "string" && !current) return { timeOff: null, errors: [error("NOT_FOUND", null, "No time off has this id.", ["id"])] };
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { timeOff: current, errors: [error("CONFLICT", "version_old", "The time off was changed in the meantime.")] };
      }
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
    appointmentDepart: step("departed", "none", (visit) => (visit.kind === "ON_SITE" ? null : error("GUARD_FAILED", null, "Only a visit at an address has this step."))),
    appointmentArrive: step("arrived", "none"),
    appointmentStart: step("started", "none"),
    appointmentFinish: step("finished", "note"),
    appointmentReturnNeeded: step("return_needed", "reason"),
    appointmentCustomerAbsent: step("customer_absent", "reason", (visit, args) =>
      Date.parse(String(visit.startsAt)) > Date.parse(String(args.occurredAt)) ? error("GUARD_FAILED", "too_early", "The customer cannot be marked absent before the visit starts.") : null,
    ),
  };

  return { Query, Mutation };
}
