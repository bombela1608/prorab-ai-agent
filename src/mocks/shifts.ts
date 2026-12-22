import type { GraphQLFieldResolver } from "graphql";
import { LIST_PERIOD_MAX_DAYS, SHIFT_MAX_HOURS } from "@/modules/schedule/rules";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { afterLastDay } from "@/modules/schedule/free-time";
import { DAY_MS, HOUR_MS } from "@/platform/time/units";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { weekStart } from "@/ui/calendar-layout";
import type { MockRecord, Store } from "./store";

// The mock of shifts (PILOT-B6.1, #444) for the shifts page of PILOT-F8.1 (#452): the list of a period, saving and
// deleting, with the rules of src/modules/schedule/shifts.ts that a person meets on the page.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface ShiftDeps {
  storeOf: (tenantId: string) => Store;
  /** The employee of a person whose range of the permission is "own", or undefined for every employee. */
  ownEmployeeId?: (context: GraphQLContext, permission: string) => string | null | undefined;
}

const ref = (type: string, id: string) => ({ __ref: type, id });
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const nowIso = () => new Date().toISOString();
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

/**
 * The shifts of alpha at North, this week and the last: Dina works on weekdays but Wednesday and on Saturday morning,
 * Ivan in the afternoons from Monday to Wednesday, and Lee had shifts last week only, so this week the opening hours
 * count for him and "Copy last week" has something to copy.
 */
export function alphaShifts(input: { employees: { id: string; fullName: string }[]; location: { id: string; timeZone: string } }): MockRecord[] {
  const zone = input.location.timeZone;
  const monday = weekStart(dateInZone(new Date(), zone));
  const person = (name: string) => input.employees.find((employee) => employee.fullName === name)!;
  const shift = (name: string, week: number, day: number, from: string, to: string): MockRecord => ({
    __typename: "Shift",
    id: newId(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    version: 1,
    employee: ref("Employee", person(name).id),
    location: ref("Location", input.location.id),
    startsAt: zonedToUtcOrThrow(addDays(monday, week * 7 + day), from, zone).toISOString(),
    endsAt: zonedToUtcOrThrow(addDays(monday, week * 7 + day), to, zone).toISOString(),
  });
  const weeks = [-1, 0].flatMap((week) => [
    ...[0, 1, 3, 4].map((day) => shift("Dina Roy", week, day, "08:00", "16:00")),
    shift("Dina Roy", week, 5, "09:00", "13:00"),
    ...[0, 1, 2].map((day) => shift("Ivan Petrov", week, day, "12:00", "20:00")),
  ]);
  const lee = [0, 1, 2, 3, 4].map((day) => shift("Lee Chan", -1, day, "08:00", "16:00"));
  return [...weeks, ...lee];
}

export function shiftResolvers(deps: ShiftDeps) {
  const overlaps = (record: MockRecord, from: number, to: number) => Date.parse(String(record.startsAt)) < to && from < Date.parse(String(record.endsAt));

  const Query: Record<string, Resolver> = {
    shifts: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const period = args.period as { from: Date | string; to: Date | string };
      const from = new Date(period.from).getTime();
      const to = new Date(period.to).getTime();
      if (to - from > LIST_PERIOD_MAX_DAYS * DAY_MS) throw new AppError("VALIDATION", `The period is longer than ${LIST_PERIOD_MAX_DAYS} days.`);
      const employeeIds = (args.employeeIds as string[] | null | undefined) ?? null;
      const own = deps.ownEmployeeId?.(context, "schedule.read");
      return deps
        .storeOf(session.tenantId)
        .all("Shift")
        .filter((shift) => overlaps(shift, from, to) && (own === undefined || idOf(shift.employee) === own) && (!employeeIds || employeeIds.includes(idOf(shift.employee) ?? "")))
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)) || a.id.localeCompare(b.id));
    },
  };

  const Mutation: Record<string, Resolver> = {
    // The order of the server: the times, the shift, the employee, the location, leaving, the version, and overlap.
    shiftSave: (_parent, args, context) => {
      const session = allowed(context, "shift.manage");
      const store = deps.storeOf(session.tenantId);
      const startsAt = new Date(String(args.startsAt));
      const endsAt = new Date(String(args.endsAt));
      if (endsAt <= startsAt) return { shift: null, errors: [error("VALIDATION", "invalid", "The end is before the start.", ["endsAt"])] };
      if (endsAt.getTime() - startsAt.getTime() > SHIFT_MAX_HOURS * HOUR_MS) {
        return { shift: null, errors: [error("VALIDATION", "too_long", `A shift can be at most ${SHIFT_MAX_HOURS} hours long.`, ["endsAt"])] };
      }
      const current = typeof args.id === "string" ? store.get("Shift", args.id) : null;
      if (typeof args.id === "string" && !current) return { shift: null, errors: [error("NOT_FOUND", null, "No shift has this id.", ["id"])] };
      const employee = store.get("Employee", String(args.employeeId));
      if (!employee) return { shift: null, errors: [error("VALIDATION", "invalid", "The employee does not exist.", ["employeeId"])] };
      const location = store.get("Location", String(args.locationId));
      if (!location) return { shift: null, errors: [error("VALIDATION", "invalid", "The location does not exist.", ["locationId"])] };
      if (typeof employee.leftOn === "string" && afterLastDay(new Date(`${employee.leftOn}T00:00:00Z`), String(location.timeZone)).getTime() <= startsAt.getTime()) {
        return { shift: null, errors: [error("GUARD_FAILED", "employee_left", "The employee has left by then.", ["employeeId"])] };
      }
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { shift: current, errors: [error("CONFLICT", "version_old", "The shift was changed in the meantime.")] };
      }
      const other = store
        .all("Shift")
        .some((shift) => shift.id !== current?.id && idOf(shift.employee) === employee.id && overlaps(shift, startsAt.getTime(), endsAt.getTime()));
      if (other) return { shift: current, errors: [error("VALIDATION", "shift_overlap", "The employee has another shift at this time.", ["startsAt"])] };
      const fields = { employee: ref("Employee", employee.id), location: ref("Location", location.id), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), updatedAt: nowIso() };
      if (current) return { shift: Object.assign(current, fields, { version: Number(current.version) + 1 }), errors: [] };
      return { shift: store.put({ __typename: "Shift", id: newId(), createdAt: nowIso(), version: 1, ...fields }), errors: [] };
    },
    shiftDelete: (_parent, args, context) => {
      const session = allowed(context, "shift.manage");
      const store = deps.storeOf(session.tenantId);
      if (!store.get("Shift", String(args.id))) return { deletedId: null, errors: [error("NOT_FOUND", null, "No shift has this id.", ["id"])] };
      store.remove("Shift", String(args.id));
      return { deletedId: args.id, errors: [] };
    },
  };

  return { Query, Mutation };
}
