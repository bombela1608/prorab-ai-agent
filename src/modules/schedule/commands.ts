import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { addressSchema } from "@/modules/company/location-input";
import type { BusinessHours } from "@/modules/company/business-hours";
import { defineCommand, ok, refused, refusedWith, RefusedError, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { customersInRange } from "@/modules/crm/queries";
import { employeesInRange } from "@/modules/team/queries";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { APPOINTMENT, created, HOLD_EXPIRED, mustTransition, startTimer, transition } from "@/platform/transitions";
import { missingSkills, requirementsOf, shiftPlan, skillsOf } from "./availability";
import { afterLastDay, workWindows } from "./free-time";
import { ordersInRange, visitsInRange } from "./queries";
import { HOLD_MINUTES, isTimeOffKind, PAST_START_MINUTES, STEP_AHEAD_MINUTES, STEP_LATE_HOURS, VISIT_TEXT_MAX, visitStepRefusal } from "./rules";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { settlePeriods, shortenPeriods, travelProblem, visitsBefore } from "./travel";

// Commands of visits and time off: MVP-B7 in docs/milestones/mvp/backend.md. Each returns the id of its record; the
// resolver reads it after the change.

/** Orders that can get a visit. */
const ORDERS_WITH_VISITS = new Set(["requested", "confirmed", "in_progress"]);
/** Kinds of visits in the MVP. Reservations come later. */
const KINDS = ["ON_SITE", "ON_PREMISES", "REMOTE"] as const;

const id = z.uuid();
const version = z.number().int().nullish();

const appointmentInput = z.object({
  followUpOfId: id.nullish(),
  orderId: id.nullish(),
  kind: z.string(),
  startsAt: z.date(),
  endsAt: z.date(),
  addressId: id.nullish(),
  locationId: id,
  employeeIds: z.array(id),
  /** The address of a time held in the chat before the customer exists (PILOT-B3). Only without an order. */
  heldAddress: addressSchema.nullish(),
  /** The chat that holds the time. The limits of held times count by it (PILOT-B3). */
  conversationId: id.nullish(),
});

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const guard = (reason: string | null, message: string): UserError => ({ code: "GUARD_FAILED", ...(reason ? { reason } : {}), message });
const TIME_TAKEN: UserError = { code: "CONFLICT", reason: "time_taken", message: "Someone on the team is not free at this time." };

/** The code of Postgres for a broken exclusion constraint: appointment_assignment_no_overlap or shift_no_overlap. */
const EXCLUSION_VIOLATION = "23P01";

/**
 * True for the error of the database when an employee would be at two visits at once: compared by its code, as the
 * driver adapter of Prisma passes it on, not by its text.
 */
export function isDoubleBooking(error: unknown): boolean {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; code?: unknown } } } } | null)?.meta?.driverAdapterError?.cause;
  return cause?.originalCode === EXCLUSION_VIOLATION || cause?.code === EXCLUSION_VIOLATION;
}

/**
 * Locks the employees of a change, in the order of their ids, so a booking and saving time off for the same person
 * cannot pass at the same time (MVP-B7). Two requests always lock in the same order and do not wait for each other.
 */
async function lockEmployees(scope: CommandScope, employeeIds: readonly string[]) {
  const sorted = [...new Set(employeeIds)].sort();
  if (sorted.length > 0) await scope.tx.$queryRaw`select id from employee where id = any(${sorted}::uuid[]) order by id for update`;
}

/** Holds whose time is over no longer take time, also before their timer has run. */
async function releaseExpiredHolds(scope: CommandScope) {
  await scope.tx.$executeRaw`
    update appointment_assignment set is_blocking = false, updated_at = ${scope.now}
    where is_blocking and appointment_id in (select id from appointment where status = 'held' and hold_expires_at <= ${scope.now})`;
}

/** A visit as the checks of its employees see it. `visitId` is the visit itself when it exists already. */
interface VisitPlan {
  employeeIds: readonly string[];
  startsAt: Date;
  endsAt: Date;
  locationId: string;
  kind: string;
  addressId: string | null;
  orderId?: string | null;
  visitId: string | null;
}

/**
 * Why employees cannot do a visit at a time, or null if they can: unknown or left, outside their working time, time
 * off, a missing skill, or too little time to travel from the visit before or to the visit after (PILOT-B6). Taken times
 * are refused by the database when the visit is written.
 */
async function employeeProblem(scope: CommandScope, input: VisitPlan): Promise<UserError | null> {
  const { tx } = scope;
  // Each employee once: a repeated id would conflict with itself and answer time_taken.
  if (new Set(input.employeeIds).size !== input.employeeIds.length) return invalid(["input", "employeeIds"], "An employee is chosen twice.");
  const location = await tx.location.findFirst({ where: { id: input.locationId, archivedAt: null } });
  if (!location) return invalid(["input", "locationId"], "The location does not exist.");
  // Only employees in the person's range who can work at this location, as free times offer them; another one is
  // answered as unknown, so an id reveals nothing.
  const reachable = employeesInRange(scopeFilter(scope, "schedule.manage"), [input.locationId]);
  const employees = await tx.employee.findMany({ where: { AND: [{ id: { in: [...input.employeeIds] } }, reachable] }, select: { id: true, leftOn: true } });
  if (employees.length !== new Set(input.employeeIds).size) return invalid(["input", "employeeIds"], "An employee does not exist.");
  // The day of the location: an employee works to the end of their last day there, not to midnight UTC. The whole
  // visit must end by then, as free times count it.
  if (employees.some((employee) => employee.leftOn && input.endsAt.getTime() > afterLastDay(employee.leftOn, location.timeZone).getTime()))
    return guard("employee_left", "The employee has left the company.");
  // Each employee works then: in a shift in a week with a shift, else in the opening hours (PILOT-B6).
  const plan = await shiftPlan(tx, { employeeIds: input.employeeIds, locationId: location.id, zone: location.timeZone, from: input.startsAt, to: input.endsAt });
  const windows = workWindows({ hours: location.businessHours as BusinessHours, zone: location.timeZone, from: input.startsAt, to: input.endsAt, employeeIds: input.employeeIds, plan });
  const works = (employeeId: string) => (windows.get(employeeId) ?? []).some((window) => window.from <= input.startsAt.getTime() && input.endsAt.getTime() <= window.to);
  if (!input.employeeIds.every(works)) return guard("outside_hours", "This time is outside the working time.");
  const away = await tx.timeOff.count({
    where: { employeeId: { in: [...input.employeeIds] }, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt }, decision: { not: "rejected" } },
  });
  if (away > 0) return guard("time_off", "The employee has time off then.");
  const skills = input.orderId ? await skillProblem(scope, input.orderId, input.employeeIds) : null;
  if (skills) return skills;
  return travelProblem(tx, scope, { id: input.visitId, kind: input.kind, addressId: input.addressId, locationId: input.locationId, startsAt: input.startsAt, endsAt: input.endsAt }, input.employeeIds);
}

/**
 * The employees of a visit together must have the skills that the services of its order need, each with its number of
 * people; one person can cover several (PILOT-B6). Otherwise GUARD_FAILED with `skill_missing` and the names of the
 * missing skills in `details`. Cost: two or three queries.
 */
async function skillProblem(scope: CommandScope, orderId: string, employeeIds: readonly string[]): Promise<UserError | null> {
  const { tx } = scope;
  const lines = await tx.orderLine.findMany({ where: { orderId, removedAt: null, catalogItemId: { not: null } }, select: { catalogItemId: true } });
  const needed = await requirementsOf(tx, lines.map((line) => line.catalogItemId!));
  if (needed.size === 0) return null;
  const missing = missingSkills(needed, employeeIds, await skillsOf(tx, employeeIds, [...needed.keys()]));
  if (missing.length === 0) return null;
  const names = (await tx.skill.findMany({ where: { id: { in: missing } }, select: { name: true }, orderBy: { name: "asc" } })).map((skill) => skill.name);
  return { code: "GUARD_FAILED", reason: "skill_missing", message: "The employees of the visit do not have every skill that it needs.", details: { skills: names } };
}

/**
 * Gives a visit its employees for its time. The exclusion constraint of appointment_assignment refuses a time that is
 * taken; the whole change is then rolled back and answers CONFLICT with `time_taken`. The periods of the visit, of the
 * visits before its old time and before its new time then end after the travel to their next visit (PILOT-B6).
 */
async function assign(scope: CommandScope, visitId: string, employeeIds: readonly string[], startsAt: Date, endsAt: Date) {
  const { tx, tenantId, now } = scope;
  const old = await tx.$queryRaw<{ employee_id: string; starts_at: Date }[]>`
    select employee_id, lower(period) as starts_at from appointment_assignment where appointment_id = ${visitId}::uuid and is_blocking`;
  const beforeOld = old.length > 0 ? await visitsBefore(tx, now, old.map((row) => row.employee_id), { startsAt: old[0].starts_at, endsAt: old[0].starts_at }, visitId) : [];
  await tx.appointmentAssignment.deleteMany({ where: { appointmentId: visitId } });
  // The visits before the new time end their period with the visit for now, so the new one fits after them.
  const beforeNew = await visitsBefore(tx, now, employeeIds, { startsAt, endsAt }, visitId);
  await shortenPeriods(tx, beforeNew);
  try {
    for (const [index, employeeId] of employeeIds.entries()) {
      await tx.$executeRaw`
        insert into appointment_assignment (id, tenant_id, appointment_id, employee_id, is_lead, period, is_blocking, created_at, updated_at)
        values (${newId()}::uuid, ${tenantId}::uuid, ${visitId}::uuid, ${employeeId}::uuid, ${index === 0}, tstzrange(${startsAt}, ${endsAt}, '[)'), true, ${now}, ${now})`;
    }
  } catch (error) {
    if (isDoubleBooking(error)) throw new RefusedError([TIME_TAKEN]);
    throw error;
  }
  await settlePeriods(tx, scope, [visitId, ...beforeOld, ...beforeNew]);
}

/**
 * Holds a time for 10 minutes, before or with its order. With the id of a hold it changes its time, employees or order
 * and starts the 10 minutes again; the old time is free at once. A start more than 15 minutes ago is refused.
 */
export const holdAppointment = defineCommand({
  name: "appointment.hold",
  permission: "schedule.manage",
  input: z.object({ id: id.nullish(), input: appointmentInput, version }),
  async run(scope, { id: holdId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const errors: UserError[] = [];
    if (!(KINDS as readonly string[]).includes(input.kind)) errors.push(invalid(["input", "kind"], "This kind of visit does not exist in the MVP."));
    if (input.endsAt <= input.startsAt) errors.push(invalid(["input", "endsAt"], "The end is before the start."));
    if (input.employeeIds.length === 0) errors.push(invalid(["input", "employeeIds"], "Choose who comes.", "required"));
    if (input.heldAddress && (input.orderId || input.addressId)) errors.push(invalid(["input", "heldAddress"], "A held address is only for a time without an order."));
    if (input.kind === "ON_SITE" && !input.addressId && !input.heldAddress) errors.push(invalid(["input", "addressId"], "A visit at an address needs the address.", "required"));
    if (errors.length > 0) return refused(...errors);
    if (input.startsAt.getTime() < now.getTime() - PAST_START_MINUTES * MINUTE_MS) return refused(guard("time_past", "This time is in the past."));
    const locations = scopeFilter(scope, "schedule.manage").locationIds;
    if (locations !== null && !locations.includes(input.locationId)) return refused(invalid(["input", "locationId"], "The location does not exist."));

    // The order, the address and the earlier visit must be in the person's range, as if they were read.
    const order = input.orderId ? await tx.salesOrder.findFirst({ where: { AND: [{ id: input.orderId }, readable(scope, "order.read", ordersInRange)] } }) : null;
    if (input.orderId && !order) return refused(invalid(["input", "orderId"], "The order does not exist."));
    if (order && !ORDERS_WITH_VISITS.has(order.status)) return refused({ code: "INVALID_TRANSITION", message: `A ${order.status} order cannot get a visit.` });
    if (input.addressId) {
      const address = await tx.customerAddress.findFirst({ where: { id: input.addressId, archivedAt: null, customer: readable(scope, "customer.read", customersInRange) } });
      if (!address || (order && address.customerId !== order.customerId)) return refused(invalid(["input", "addressId"], "The address is not one of the customer."));
    }
    if (input.followUpOfId) {
      const earlier = { AND: [{ id: input.followUpOfId }, order ? { orderId: order.id } : {}, readable(scope, "schedule.read", visitsInRange)] };
      if ((await tx.appointment.count({ where: earlier })) === 0) return refused(invalid(["input", "followUpOfId"], "The earlier visit does not exist."));
    }

    let current = null;
    if (holdId) {
      await tx.$executeRaw`select 1 from appointment where id = ${holdId}::uuid for update`;
      current = await tx.appointment.findFirst({ where: { AND: [{ id: holdId }, visitsInRange(scopeFilter(scope, "schedule.manage"))] } });
      if (!current) return refused({ code: "NOT_FOUND", message: "No visit has this id.", field: ["id"] });
      if (seen != null && seen !== current.version)
        return refusedWith({ id: holdId }, { code: "CONFLICT", reason: "version_old", message: "The visit was changed in the meantime." });
      if (current.status !== "held" || (current.holdExpiresAt && current.holdExpiresAt <= now))
        return refusedWith({ id: holdId }, guard("hold_expired", "The held time is no longer kept."));
    }

    await lockEmployees(scope, input.employeeIds);
    await releaseExpiredHolds(scope);
    const problem = await employeeProblem(scope, { ...input, addressId: input.addressId ?? null, orderId: order?.id ?? null, visitId: current?.id ?? null });
    if (problem) return current ? refusedWith({ id: current.id }, problem) : refused(problem);

    const holdExpiresAt = new Date(now.getTime() + HOLD_MINUTES * MINUTE_MS);
    const fields = {
      orderId: input.orderId ?? null,
      kind: input.kind.toLowerCase(),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      holdExpiresAt,
      addressId: input.addressId ?? null,
      locationId: input.locationId,
      followUpOfId: input.followUpOfId ?? null,
      heldAddress: input.heldAddress ?? Prisma.DbNull,
      conversationId: input.conversationId ?? current?.conversationId ?? null,
      updatedAt: now,
    };
    const visitId = current?.id ?? newId();
    if (current) await tx.appointment.update({ where: { id: visitId }, data: { ...fields, version: { increment: 1 } } });
    else await tx.appointment.create({ data: { id: visitId, tenantId, status: APPOINTMENT.initial, ...fields, createdAt: now } });
    await assign(scope, visitId, input.employeeIds, input.startsAt, input.endsAt);
    if (!current) await created(scope, { workflow: APPOINTMENT, id: visitId });
    await startTimer(scope, { workflow: APPOINTMENT, id: visitId }, HOLD_EXPIRED, holdExpiresAt);
    return ok({ id: visitId });
  },
});

/** Matches nothing: the person lacks the permission that reads the records. */
const NOTHING = { id: { in: [] as string[] } };

/** The range of a read permission as a filter of its records, or nothing without the permission. */
function readable<Where>(scope: CommandScope, permission: string, inRange: (filter: ScopeFilter) => Where): Where | typeof NOTHING {
  return scope.can(permission) ? inRange(scopeFilter(scope, permission)) : NOTHING;
}

/** A visit of a change in the person's range, locked, with its version checked. */
export async function visitFor(scope: CommandScope, visitId: string, seen: number | null | undefined, permission: string) {
  await scope.tx.$executeRaw`select 1 from appointment where id = ${visitId}::uuid for update`;
  const visit = await scope.tx.appointment.findFirst({ where: { AND: [{ id: visitId }, visitsInRange(scopeFilter(scope, permission))] } });
  if (!visit) return { refusal: refused({ code: "NOT_FOUND", message: "No visit has this id.", field: ["id"] }) };
  if (seen != null && seen !== visit.version)
    return { refusal: refusedWith({ id: visit.id }, { code: "CONFLICT", reason: "version_old", message: "The visit was changed in the meantime." }) };
  return { visit };
}

/**
 * Confirms a held visit of an order that is already confirmed or in progress. A visit of a requested order is confirmed
 * with the order, by orderConfirm.
 */
export const confirmAppointment = defineCommand({
  name: "appointment.confirm",
  permission: "schedule.manage",
  input: z.object({ id, version }),
  async run(scope, input) {
    const found = await visitFor(scope, input.id, input.version, "schedule.manage");
    if (!found.visit) return found.refusal!;
    const { visit } = found;
    if (visit.orderId) {
      const order = await scope.tx.salesOrder.findUniqueOrThrow({ where: { id: visit.orderId } });
      if (order.status === "requested") return refusedWith({ id: visit.id }, { code: "INVALID_TRANSITION", message: "A visit of a requested order is confirmed with the order." });
    }
    const result = await transition(scope, { workflow: APPOINTMENT, id: visit.id }, "confirmed", { version: input.version });
    if (!result.ok) return refusedWith({ id: visit.id }, ...result.errors);
    return ok({ id: visit.id });
  },
});

/**
 * Saves time off of an employee, approved at once because only the office enters it. Visits in that time stay, and the
 * calendar marks them; new visits in it are refused.
 */
export const saveTimeOff = defineCommand({
  name: "timeOff.save",
  permission: "shift.manage",
  input: z.object({ id: id.nullish(), employeeId: id, kind: z.string(), startsAt: z.date(), endsAt: z.date(), version }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    if (!isTimeOffKind(input.kind)) return refused(invalid(["kind"], "This kind of time off does not exist."));
    if (input.endsAt <= input.startsAt) return refused(invalid(["endsAt"], "The end is before the start."));
    const employees = readable(scope, "employee.read", employeesInRange);
    if ((await tx.employee.count({ where: { AND: [{ id: input.employeeId }, employees] } })) === 0) return refused(invalid(["employeeId"], "The employee does not exist."));
    // Time off outside the person's range is refused before anything is locked, so they never wait for its row.
    const notFound: UserError = { code: "NOT_FOUND", message: "No time off has this id.", field: ["id"] };
    if (input.id && (await tx.timeOff.count({ where: { id: input.id, employee: employees } })) === 0) return refused(notFound);
    // The time off first, then both employees at once in the order of lockEmployees: a change may move the time off to
    // another employee, and two moves in opposite directions cannot wait for each other.
    const before = input.id ? (await tx.$queryRaw<{ employee_id: string }[]>`select employee_id from time_off where id = ${input.id}::uuid for update`)[0]?.employee_id : undefined;
    await lockEmployees(scope, before ? [input.employeeId, before] : [input.employeeId]);
    const fields = {
      employeeId: input.employeeId,
      kind: input.kind,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      decision: "approved",
      approvedBy: scope.actor.type === "member" ? scope.actor.id : null,
      updatedAt: now,
    };
    if (!input.id) {
      const created = await tx.timeOff.create({ data: { id: newId(), tenantId, ...fields, createdAt: now } });
      return ok({ id: created.id });
    }
    const current = await tx.timeOff.findFirst({ where: { id: input.id, employee: employees } });
    // Moved out of the range or deleted while this waited for the lock.
    if (!current) return refused(notFound);
    if (input.version != null && input.version !== current.version)
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The time off was changed in the meantime." });
    await tx.timeOff.update({ where: { id: current.id }, data: { ...fields, version: { increment: 1 } } });
    return ok({ id: current.id });
  },
});

export const deleteTimeOff = defineCommand({
  name: "timeOff.delete",
  permission: "shift.manage",
  input: z.object({ id }),
  async run(scope, input) {
    const current = await scope.tx.timeOff.findFirst({ where: { id: input.id, employee: readable(scope, "employee.read", employeesInRange) } });
    if (!current) return refused({ code: "NOT_FOUND", message: "No time off has this id.", field: ["id"] });
    await scope.tx.timeOff.delete({ where: { id: current.id } });
    return ok({ id: current.id });
  },
});

/**
 * Moves a scheduled or en-route visit to a new time, and with employeeIds also to other employees, in one step. The
 * new time must be free and in the opening hours, and not in time off; a refused move leaves the visit where it was.
 */
export const rescheduleAppointment = defineCommand({
  name: "appointment.reschedule",
  permission: "schedule.manage",
  input: z.object({ id, startsAt: z.date(), endsAt: z.date(), employeeIds: z.array(id).nullish(), notify: z.boolean().nullish(), version }),
  async run(scope, input) {
    const { tx, now } = scope;
    const found = await visitFor(scope, input.id, input.version, "schedule.manage");
    if (!found.visit) return found.refusal!;
    const { visit } = found;
    if (input.endsAt <= input.startsAt) return refusedWith({ id: visit.id }, invalid(["endsAt"], "The end is before the start."));
    if (input.startsAt.getTime() < now.getTime() - PAST_START_MINUTES * MINUTE_MS) return refusedWith({ id: visit.id }, guard("time_past", "This time is in the past."));
    const employeeIds =
      input.employeeIds ?? (await tx.appointmentAssignment.findMany({ where: { appointmentId: visit.id }, orderBy: [{ isLead: "desc" }, { createdAt: "asc" }] })).map((entry) => entry.employeeId);
    if (employeeIds.length === 0) return refusedWith({ id: visit.id }, invalid(["employeeIds"], "Choose who comes.", "required"));
    // A moved visit raises its link_version, so the link that was sent for the old time stops (PILOT-B4).
    const moved = input.startsAt.getTime() !== visit.startsAt.getTime() || input.endsAt.getTime() !== visit.endsAt.getTime();
    // The event says whether the time moved and whether the customer is told; `notify: false` keeps them from being told
    // (PILOT-B8). Reminders follow the new time either way.
    const result = await transition(scope, { workflow: APPOINTMENT, id: visit.id }, "rescheduled", {
      version: input.version,
      values: { startsAt: input.startsAt, endsAt: input.endsAt, employeeIds, moved, notify: input.notify !== false },
    });
    if (!result.ok) return refusedWith({ id: visit.id }, ...result.errors);
    await lockEmployees(scope, employeeIds);
    await releaseExpiredHolds(scope);
    const problem = await employeeProblem(scope, { ...placeOf(visit), employeeIds, startsAt: input.startsAt, endsAt: input.endsAt });
    // Refusing throws, so the status and history written above are rolled back with the rest.
    if (problem) throw new RefusedError([problem]);
    await tx.appointment.update({
      where: { id: visit.id },
      data: { startsAt: input.startsAt, endsAt: input.endsAt, departedAt: null, updatedAt: now, ...(moved ? { linkVersion: { increment: 1 } } : {}) },
    });
    await assign(scope, visit.id, employeeIds, input.startsAt, input.endsAt);
    return ok({ id: visit.id });
  },
});

/** The place of a saved visit, for employeeProblem. */
const placeOf = (visit: { id: string; kind: string; addressId: string | null; locationId: string; orderId: string | null }) => ({
  visitId: visit.id,
  orderId: visit.orderId,
  kind: visit.kind,
  addressId: visit.addressId,
  locationId: visit.locationId,
});

/** Gives a scheduled visit to other employees, who must be free at its time. */
export const reassignAppointment = defineCommand({
  name: "appointment.reassign",
  permission: "schedule.manage",
  input: z.object({ id, employeeIds: z.array(id), version }),
  async run(scope, input) {
    const found = await visitFor(scope, input.id, input.version, "schedule.manage");
    if (!found.visit) return found.refusal!;
    const { visit } = found;
    if (input.employeeIds.length === 0) return refusedWith({ id: visit.id }, invalid(["employeeIds"], "Choose who comes.", "required"));
    const result = await transition(scope, { workflow: APPOINTMENT, id: visit.id }, "reassigned", { version: input.version, values: { employeeIds: input.employeeIds } });
    if (!result.ok) return refusedWith({ id: visit.id }, ...result.errors);
    await lockEmployees(scope, input.employeeIds);
    await releaseExpiredHolds(scope);
    const problem = await employeeProblem(scope, { ...placeOf(visit), employeeIds: input.employeeIds, startsAt: visit.startsAt, endsAt: visit.endsAt });
    if (problem) throw new RefusedError([problem]);
    await assign(scope, visit.id, input.employeeIds, visit.startsAt, visit.endsAt);
    return ok({ id: visit.id });
  },
});

/** Visits that move to the person who takes over: those not started. Started ones end with the one who started them. */
const HANDED_OVER = ["held", "scheduled"];

/**
 * Gives the open visits of an employee who leaves to the employee who takes over, where that one is free then: no
 * blocking visit and no time off at that time. The others stay with the one who leaves; the members page links to
 * them. A scheduled visit is reassigned through its workflow, so its history and live updates show the change.
 * Called when a member is removed (MVP-B4, I3). Cost: per visit one check of busy times and time off, and the new rows.
 */
export async function handOverVisits(scope: CommandScope, fromEmployeeId: string, toEmployeeId: string): Promise<{ moved: string[]; stayed: string[] }> {
  const { tx, now } = scope;
  // The visits first, in the order of their ids, then the employees, as reschedule, reassign and hold lock them; a
  // removal at the same time as a change of the same visit cannot wait for each other.
  const open = { status: { in: HANDED_OVER }, endsAt: { gt: now }, assignments: { some: { employeeId: fromEmployeeId } } };
  const found = (await tx.appointment.findMany({ where: open, select: { id: true } })).map((visit) => visit.id).sort();
  const locked = new Set(
    found.length > 0 ? (await tx.$queryRaw<{ id: string }[]>`select id from appointment where id = any(${found}::uuid[]) order by id for update`).map((row) => row.id) : [],
  );
  await lockEmployees(scope, [fromEmployeeId, toEmployeeId]);
  await releaseExpiredHolds(scope);
  const visits = await tx.appointment.findMany({
    where: open,
    include: { assignments: { orderBy: { isLead: "desc" } } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const moved: string[] = [];
  const stayed: string[] = [];
  for (const visit of visits) {
    // Booked in the meantime: not locked in order, so it stays with the one who leaves, and the members page links to it.
    if (!locked.has(visit.id)) {
      stayed.push(visit.id);
      continue;
    }
    const [{ busy }] = await tx.$queryRaw<{ busy: number }[]>`
      select count(*)::int as busy from appointment_assignment
      where employee_id = ${toEmployeeId}::uuid and is_blocking and appointment_id <> ${visit.id}::uuid and period && tstzrange(${visit.startsAt}, ${visit.endsAt}, '[)')`;
    const away = await tx.timeOff.count({ where: { employeeId: toEmployeeId, startsAt: { lt: visit.endsAt }, endsAt: { gt: visit.startsAt }, decision: { not: "rejected" } } });
    const travel = busy > 0 || away > 0 ? null : await travelProblem(tx, scope, visit, [toEmployeeId]);
    if (busy > 0 || away > 0 || travel) {
      stayed.push(visit.id);
      continue;
    }
    const employeeIds = [...new Set(visit.assignments.map((assignment) => (assignment.employeeId === fromEmployeeId ? toEmployeeId : assignment.employeeId)))];
    if (visit.status === "scheduled") await mustTransition(scope, { workflow: APPOINTMENT, id: visit.id }, "reassigned", { values: { employeeIds } });
    await assign(scope, visit.id, employeeIds, visit.startsAt, visit.endsAt);
    moved.push(visit.id);
  }
  return { moved, stayed };
}

/** Cancels a visit with a reason; its time is free at once. Cancelling the only visit leaves the order confirmed. */
export const cancelAppointment = defineCommand({
  name: "appointment.cancel",
  permission: "schedule.manage",
  input: z.object({ id, reason: z.string(), version }),
  async run(scope, input) {
    const reason = input.reason.trim();
    if (!reason) return refused(invalid(["reason"], "Enter the reason.", "required"));
    if (reason.length > VISIT_TEXT_MAX) return refused(invalid(["reason"], "The reason is too long.", "too_long"));
    const found = await visitFor(scope, input.id, input.version, "schedule.manage");
    if (!found.visit) return found.refusal!;
    const { visit } = found;
    const employees = (await scope.tx.appointmentAssignment.findMany({ where: { appointmentId: visit.id, isBlocking: true }, select: { employeeId: true } })).map((row) => row.employeeId);
    // The visit (visitFor), then its employees, then the transition that frees its assignments: a booking for the same
    // employee locks them before it writes the assignment of the visit before, so the two cannot wait for each other.
    await lockEmployees(scope, employees);
    const result = await transition(scope, { workflow: APPOINTMENT, id: input.id }, "cancelled", { version: input.version, reason });
    if (!result.ok) return refusedWith({ id: input.id }, ...result.errors);
    await scope.tx.appointment.update({ where: { id: input.id }, data: { cancelReason: reason } });
    // The visit before it may now travel to the next one: its period is calculated again (PILOT-B6).
    await settlePeriods(scope.tx, scope, await visitsBefore(scope.tx, scope.now, employees, visit, visit.id));
    return ok({ id: input.id });
  },
});

/** The column of the time of each step. */
const STEP_COLUMNS: Record<string, "departedAt" | "arrivedAt" | "startedAt" | "finishedAt" | null> = {
  departed: "departedAt",
  arrived: "arrivedAt",
  started: "startedAt",
  finished: "finishedAt",
  return_needed: "finishedAt",
  customer_absent: null,
};

/**
 * A step of a visit, reported by its employee or by the office, with the time it happened. It may be up to 5 minutes
 * ahead, which counts as now, and up to 24 hours old. The note of "finish" and the reasons of "return needed" and
 * "customer absent" are saved as notes on the order.
 */
function stepCommand(name: string, event: string, text: "none" | "note" | "reason") {
  const extra = text === "note" ? { note: z.string().nullish() } : text === "reason" ? { reason: z.string() } : {};
  return defineCommand({
    name,
    permission: "work.perform",
    input: z.object({ id, occurredAt: z.date(), version, ...extra }),
    async run(scope, input: { id: string; occurredAt: Date; version?: number | null; note?: string | null; reason?: string }) {
      const { tx, now } = scope;
      if (input.occurredAt.getTime() > now.getTime() + STEP_AHEAD_MINUTES * MINUTE_MS) return refused(invalid(["occurredAt"], "This time is in the future.", "time_future"));
      if (input.occurredAt.getTime() < now.getTime() - STEP_LATE_HOURS * HOUR_MS) return refused({ ...invalid(["occurredAt"], "This time is too long ago.", "time_too_old"), details: { hours: STEP_LATE_HOURS } });
      const occurredAt = input.occurredAt > now ? now : input.occurredAt;
      const words = (text === "reason" ? (input.reason ?? "") : (input.note ?? "")).trim();
      if (text === "reason" && !words) return refused(invalid(["reason"], "Enter the reason.", "required"));
      if (words.length > VISIT_TEXT_MAX) return refused(invalid([text === "reason" ? "reason" : "note"], "This is too long.", "too_long"));
      const found = await visitFor(scope, input.id, input.version, "work.perform");
      if (!found.visit) return found.refusal!;
      const { visit } = found;
      const employees = await tx.appointmentAssignment.count({ where: { appointmentId: visit.id } });
      const refusal = visitStepRefusal(event, { kind: visit.kind, employees });
      if (refusal) return refusedWith({ id: visit.id }, guard(null, refusal));
      if (event === "customer_absent" && occurredAt < visit.startsAt)
        return refusedWith({ id: visit.id }, guard("too_early", "The customer cannot be marked absent before the visit starts."));
      const result = await transition(scope, { workflow: APPOINTMENT, id: visit.id }, event, { version: input.version, occurredAt, reason: text === "reason" ? words : null });
      if (!result.ok) return refusedWith({ id: visit.id }, ...result.errors);
      const column = STEP_COLUMNS[event];
      if (column) await tx.appointment.update({ where: { id: visit.id }, data: { [column]: occurredAt } });
      const author = scope.actor.type === "member" ? scope.actor.id : null;
      if (words && visit.orderId && author) {
        await tx.note.create({
          data: {
            id: newId(),
            tenantId: scope.tenantId,
            subjectType: "sales_order",
            subjectId: visit.orderId,
            authorMembershipId: author,
            body: words,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      return ok({ id: visit.id });
    },
  });
}

export const departAppointment = stepCommand("appointment.depart", "departed", "none");
export const arriveAppointment = stepCommand("appointment.arrive", "arrived", "none");
export const startAppointment = stepCommand("appointment.start", "started", "none");
export const finishAppointment = stepCommand("appointment.finish", "finished", "note");
export const returnNeededAppointment = stepCommand("appointment.returnNeeded", "return_needed", "reason");
export const customerAbsentAppointment = stepCommand("appointment.customerAbsent", "customer_absent", "reason");
