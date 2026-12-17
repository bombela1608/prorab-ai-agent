import { z } from "zod";
import type { BusinessHours } from "@/modules/company/business-hours";
import { defineCommand, ok, refused, refusedWith, RefusedError, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { APPOINTMENT, created, HOLD_EXPIRED, startTimer, transition } from "@/platform/transitions";
import { withinOpeningHours } from "./free-time";
import { visitsInRange } from "./queries";
import { HOLD_MINUTES, isTimeOffKind, PAST_START_MINUTES } from "./rules";

// Commands of visits and time off: MVP-B7 in docs/milestones/mvp/backend.md. Each returns the id of its record; the
// resolver reads it after the change.

const MINUTE_MS = 60_000;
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
});

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const guard = (reason: string, message: string): UserError => ({ code: "GUARD_FAILED", reason, message });
const TIME_TAKEN: UserError = { code: "CONFLICT", reason: "time_taken", message: "Someone on the team is not free at this time." };

/** True for the error of the database when an employee would be at two visits at once. */
export function isDoubleBooking(error: unknown): boolean {
  const text = JSON.stringify(error, Object.getOwnPropertyNames(error ?? {})) + String((error as { message?: unknown })?.message ?? "");
  return text.includes("23P01") || text.includes("appointment_assignment_no_overlap");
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

/**
 * Why employees cannot do a visit at a time, or null if they can: unknown or left, outside the opening hours of the
 * location, or time off. Taken times are refused by the database when the visit is written.
 */
async function employeeProblem(scope: CommandScope, input: { employeeIds: readonly string[]; startsAt: Date; endsAt: Date; locationId: string }): Promise<UserError | null> {
  const { tx } = scope;
  const location = await tx.location.findFirst({ where: { id: input.locationId, archivedAt: null } });
  if (!location) return invalid(["input", "locationId"], "The location does not exist.");
  const employees = await tx.employee.findMany({ where: { id: { in: [...input.employeeIds] } }, select: { id: true, leftOn: true } });
  if (employees.length !== new Set(input.employeeIds).size) return invalid(["input", "employeeIds"], "An employee does not exist.");
  const day = input.startsAt.toISOString().slice(0, 10);
  if (employees.some((employee) => employee.leftOn && employee.leftOn.toISOString().slice(0, 10) < day)) return guard("employee_left", "The employee has left the company.");
  if (!withinOpeningHours(location.businessHours as BusinessHours, location.timeZone, input.startsAt, input.endsAt))
    return guard("outside_hours", "This time is outside the opening hours.");
  const away = await tx.timeOff.count({
    where: { employeeId: { in: [...input.employeeIds] }, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt }, decision: { not: "rejected" } },
  });
  if (away > 0) return guard("time_off", "The employee has time off then.");
  return null;
}

/**
 * Gives a visit its employees for its time. The exclusion constraint of appointment_assignment refuses a time that is
 * taken; the whole change is then rolled back and answers CONFLICT with `time_taken`.
 */
async function assign(scope: CommandScope, visitId: string, employeeIds: readonly string[], startsAt: Date, endsAt: Date) {
  const { tx, tenantId, now } = scope;
  await tx.appointmentAssignment.deleteMany({ where: { appointmentId: visitId } });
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
    if (input.kind === "ON_SITE" && !input.addressId) errors.push(invalid(["input", "addressId"], "A visit at an address needs the address.", "required"));
    if (errors.length > 0) return refused(...errors);
    if (input.startsAt.getTime() < now.getTime() - PAST_START_MINUTES * MINUTE_MS) return refused(guard("time_past", "This time is in the past."));
    const locations = scopeFilter(scope, "schedule.manage").locationIds;
    if (locations !== null && !locations.includes(input.locationId)) return refused(invalid(["input", "locationId"], "The location does not exist."));

    const order = input.orderId ? await tx.salesOrder.findFirst({ where: { id: input.orderId } }) : null;
    if (input.orderId && !order) return refused(invalid(["input", "orderId"], "The order does not exist."));
    if (order && !ORDERS_WITH_VISITS.has(order.status)) return refused({ code: "INVALID_TRANSITION", message: `A ${order.status} order cannot get a visit.` });
    if (input.addressId) {
      const address = await tx.customerAddress.findFirst({ where: { id: input.addressId, archivedAt: null } });
      if (!address || (order && address.customerId !== order.customerId)) return refused(invalid(["input", "addressId"], "The address is not one of the customer."));
    }
    if (input.followUpOfId && (await tx.appointment.count({ where: { id: input.followUpOfId, ...(order ? { orderId: order.id } : {}) } })) === 0) {
      return refused(invalid(["input", "followUpOfId"], "The earlier visit does not exist."));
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
    const problem = await employeeProblem(scope, input);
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
    await lockEmployees(scope, [input.employeeId]);
    if ((await tx.employee.count({ where: { id: input.employeeId } })) === 0) return refused(invalid(["employeeId"], "The employee does not exist."));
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
    const current = await tx.timeOff.findFirst({ where: { id: input.id } });
    if (!current) return refused({ code: "NOT_FOUND", message: "No time off has this id.", field: ["id"] });
    if (input.version != null && input.version !== current.version)
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The time off was changed in the meantime." });
    await lockEmployees(scope, [current.employeeId]);
    await tx.timeOff.update({ where: { id: current.id }, data: { ...fields, version: { increment: 1 } } });
    return ok({ id: current.id });
  },
});

export const deleteTimeOff = defineCommand({
  name: "timeOff.delete",
  permission: "shift.manage",
  input: z.object({ id }),
  async run(scope, input) {
    const current = await scope.tx.timeOff.findFirst({ where: { id: input.id } });
    if (!current) return refused({ code: "NOT_FOUND", message: "No time off has this id.", field: ["id"] });
    await scope.tx.timeOff.delete({ where: { id: current.id } });
    return ok({ id: current.id });
  },
});
