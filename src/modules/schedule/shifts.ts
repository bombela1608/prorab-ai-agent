import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { employeesByIds, employeesInRange } from "@/modules/team";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { isDoubleBooking } from "./commands";
import { ids, shortPeriod } from "./queries";
import { SHIFT_MAX_HOURS } from "./rules";
import { HOUR_MS } from "@/platform/time/units";

// Shifts of PILOT-B6: the planned working time of an employee at a location. Free times read them in PILOT-B6.2; here
// they are saved, listed and kept apart. Two shifts of one employee never overlap.

const id = z.uuid();
const version = z.number().int().nullish();

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const NOT_FOUND: UserError = { code: "NOT_FOUND", message: "No shift has this id.", field: ["id"] };
const OVERLAP: UserError = { code: "VALIDATION", reason: "shift_overlap", message: "The employee has another shift at this time.", field: ["startsAt"] };

/** Shifts of the employees in a range: the range of employee.read of the person who changes them. */
function shiftsOfEmployees(scope: CommandScope): Prisma.ShiftWhereInput {
  return scope.can("employee.read") ? { employee: employeesInRange(scopeFilter(scope, "employee.read")) } : { id: { in: [] } };
}

/** Is the location in the range of shift.manage? `null` is every location. */
const atLocations = (locationId: string, locationIds: readonly string[] | null) => locationIds === null || locationIds.includes(locationId);

/**
 * Saves a shift. The employee must be in the range of the person and not have left by its start, the location, and on
 * a change the location before, in the range of shift.manage. The employee is locked first, so two saves for one person cannot both pass the overlap check;
 * the exclusion constraint shift_no_overlap refuses it in any case.
 */
export const saveShift = defineCommand({
  name: "shift.save",
  permission: "shift.manage",
  input: z.object({ id: id.nullish(), employeeId: id, locationId: id, startsAt: z.date(), endsAt: z.date(), version }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    if (input.endsAt <= input.startsAt) return refused(invalid(["endsAt"], "The end is before the start."));
    if (input.endsAt.getTime() - input.startsAt.getTime() > SHIFT_MAX_HOURS * HOUR_MS) {
      return refused(invalid(["endsAt"], `A shift can be at most ${SHIFT_MAX_HOURS} hours long.`, "too_long"));
    }
    const range = shiftsOfEmployees(scope);
    if (input.id && (await tx.shift.count({ where: { AND: [{ id: input.id }, range] } })) === 0) return refused(NOT_FOUND);
    const employee = scope.can("employee.read")
      ? await tx.employee.findFirst({ where: { AND: [{ id: input.employeeId }, employeesInRange(scopeFilter(scope, "employee.read"))] } })
      : null;
    if (!employee) return refused(invalid(["employeeId"], "The employee does not exist."));
    const locations = scopeFilter(scope, "shift.manage").locationIds;
    const location = await tx.location.findUnique({ where: { id: input.locationId } });
    if (!location || !atLocations(location.id, locations)) return refused(invalid(["locationId"], "The location does not exist."));
    if (employee.leftOn && employee.leftOn.getTime() < input.startsAt.getTime()) {
      return refused({ code: "GUARD_FAILED", reason: "employee_left", message: "The employee has left by then.", field: ["employeeId"] });
    }

    // The shift first, then both employees in the order of their ids, as saveTimeOff does: a change may move the shift
    // to another employee, and two moves in opposite directions cannot wait for each other.
    const before = input.id ? (await tx.$queryRaw<{ employee_id: string }[]>`select employee_id from shift where id = ${input.id}::uuid for update`)[0]?.employee_id : undefined;
    const locked = [...new Set(before ? [input.employeeId, before] : [input.employeeId])].sort();
    await tx.$queryRaw`select id from employee where id = any(${locked}::uuid[]) order by id for update`;

    const current = input.id ? await tx.shift.findFirst({ where: { AND: [{ id: input.id }, range] } }) : null;
    // Moved out of the range or deleted while this waited for the lock. A shift at a location outside the range of
    // shift.manage cannot be moved away from it either: the person may read that shift, not change it.
    if (input.id && (!current || !atLocations(current.locationId, locations))) return refused(NOT_FOUND);
    if (current && input.version != null && input.version !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The shift was changed in the meantime." });
    }
    const overlapping = await tx.shift.count({
      where: { employeeId: input.employeeId, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt }, ...(current ? { id: { not: current.id } } : {}) },
    });
    if (overlapping > 0) return current ? refusedWith({ id: current.id }, OVERLAP) : refused(OVERLAP);

    const fields = { employeeId: input.employeeId, locationId: input.locationId, startsAt: input.startsAt, endsAt: input.endsAt, updatedAt: now };
    try {
      if (!current) {
        const created = await tx.shift.create({ data: { id: newId(), tenantId, ...fields, createdAt: now } });
        return ok({ id: created.id });
      }
      await tx.shift.update({ where: { id: current.id }, data: { ...fields, version: { increment: 1 } } });
      return ok({ id: current.id });
    } catch (error) {
      // Only if the lock above was skipped, as by a later change: the database keeps the rule.
      if (isDoubleBooking(error)) return refused(OVERLAP);
      throw error;
    }
  },
});

export const deleteShift = defineCommand({
  name: "shift.delete",
  permission: "shift.manage",
  input: z.object({ id }),
  async run(scope, input) {
    const current = await scope.tx.shift.findFirst({ where: { AND: [{ id: input.id }, shiftsOfEmployees(scope)] } });
    if (!current || !atLocations(current.locationId, scopeFilter(scope, "shift.manage").locationIds)) return refused(NOT_FOUND);
    await scope.tx.shift.delete({ where: { id: current.id } });
    return ok({ id: current.id });
  },
});

/** Shifts in the shape of the schema. Cost: one read of the employees and one of the locations. */
export async function shiftsOf(tx: Transaction, context: RequestContext, rows: Prisma.ShiftGetPayload<object>[]) {
  const employees = await employeesByIds(
    tx,
    context,
    rows.map((row) => row.employeeId),
  );
  const locations = new Map((await tx.location.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.locationId))] } } })).map((row) => [row.id, row]));
  return rows.map((row) => ({ ...row, employee: employees.get(row.employeeId), location: locations.get(row.locationId) }));
}

/** `shifts`: shifts that overlap a period, of the employees in the range of schedule.read, earliest first. */
export async function readShifts(context: RequestContext, args: Record<string, unknown>) {
  const filter = scopeFilter(context, "schedule.read");
  const range = shortPeriod(args.period);
  const employeeIds = ids(args.employeeIds, "an employee");
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.shift.findMany({
      where: {
        AND: [{ startsAt: { lt: range.to }, endsAt: { gt: range.from } }, employeeIds ? { employeeId: { in: employeeIds } } : {}, { employee: employeesInRange(filter) }],
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    });
    return shiftsOf(tx, context, rows);
  });
}

/** One shift in the shape of the schema, if it is in the range of schedule.read. */
export async function readShift(context: RequestContext, shiftId: string) {
  const filter = scopeFilter(context, "schedule.read");
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.shift.findFirst({ where: { AND: [{ id: shiftId }, { employee: employeesInRange(filter) }] } });
    return row ? (await shiftsOf(tx, context, [row]))[0] : null;
  });
}
