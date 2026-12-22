import type { BusinessHours } from "@/modules/company";
import { openIntervalsOn } from "@/modules/company";
import { visitsInRange } from "@/modules/schedule";
import { employeesByIds, employeesInRange } from "@/modules/team";
import type { RequestContext } from "@/platform/context";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { dateInZone, dayInZone } from "@/platform/time/zones";

// The block "Team today" of the dashboard (PILOT-F7.D22, #547): who works today, who is away and who is off, with the
// number of their visits today. Until shifts come with PILOT-B6, the opening hours of the location count as the shift.

/** The most rows of the block; its title opens the whole list of employees. A small company has fewer. */
export const TEAM_TODAY_MAX = 20;

export type TeamTodayStatus = "WORKING" | "AWAY" | "OFF";

export interface TeamTodayRow {
  /** The employee in the shape of the schema. */
  employee: unknown;
  status: TeamTodayStatus;
  /** For AWAY, the last day of the time off in the zone of the location; null otherwise. */
  awayUntil: string | null;
  /** The count of `appointments(period: today, employeeIds: [id], locationId)`, every status, as the block Today lists them. */
  visits: number;
}

/** The status of one employee today: away wins over the opening hours. */
export function teamStatusOf(away: boolean, open: boolean): TeamTodayStatus {
  if (away) return "AWAY";
  return open ? "WORKING" : "OFF";
}

/**
 * The rows of the block, by name, or null without employee.read and schedule.read. The employees are those of the
 * `employees` list of the location, without those who left before today; time off and visits are those that the
 * person sees with schedule.read. Without a chosen location the day and the opening hours are those of the oldest
 * location in the person's range, as `slots` takes them.
 * Cost: one transaction with five queries: the location, the ids of the employees, the employees in the shape of the
 * schema, their time off today and one grouped count of their visits today.
 */
export async function readTeamToday(context: RequestContext, locationId: string | null): Promise<TeamTodayRow[] | null> {
  if (!context.can("employee.read") || !context.can("schedule.read")) return null;
  const staff = scopeFilter(context, "employee.read");
  const schedule = scopeFilter(context, "schedule.read");
  return withTenant(context.tenantId, async (tx) => {
    const reach = staff.locationIds;
    const location = await tx.location.findFirst({
      where: { archivedAt: null, ...(locationId ? { id: locationId } : reach !== null ? { id: { in: [...reach] } } : {}) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, timeZone: true, businessHours: true },
    });
    if (!location) return [];
    const day = dayInZone(context.now, location.timeZone);
    const employees = await tx.employee.findMany({
      where: {
        AND: [
          { OR: [{ leftOn: null }, { leftOn: { gte: new Date(`${day.date}T00:00:00Z`) } }] },
          employeesInRange(staff, locationId ? [locationId] : staff.locationIds),
        ],
      },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      take: TEAM_TODAY_MAX,
      select: { id: true },
    });
    if (employees.length === 0) return [];
    const ids = employees.map((employee) => employee.id);
    const named = await employeesByIds(tx, context, ids);
    const away = await tx.timeOff.findMany({
      where: {
        AND: [
          { employeeId: { in: ids }, startsAt: { lt: day.to }, endsAt: { gt: day.from }, decision: { not: "rejected" } },
          { employee: employeesInRange(schedule) },
        ],
      },
      select: { employeeId: true, endsAt: true },
    });
    const visits = await tx.appointmentAssignment.groupBy({
      by: ["employeeId"],
      where: {
        employeeId: { in: ids },
        appointment: { AND: [visitsInRange(schedule), { startsAt: { lt: day.to }, endsAt: { gt: day.from } }, locationId ? { locationId } : {}] },
      },
      _count: { _all: true },
    });
    // The last day of time off is the day of its last instant: time off to midnight ends the day before.
    const until = new Map<string, number>();
    for (const entry of away) until.set(entry.employeeId, Math.max(until.get(entry.employeeId) ?? 0, entry.endsAt.getTime() - 1));
    const counts = new Map(visits.map((row) => [row.employeeId, row._count._all]));
    const open = openIntervalsOn(location.businessHours as unknown as BusinessHours, day.date).length > 0;
    return ids.map((id) => {
      const last = until.get(id);
      return {
        employee: named.get(id),
        status: teamStatusOf(last !== undefined, open),
        awayUntil: last === undefined ? null : dateInZone(new Date(last), location.timeZone),
        visits: counts.get(id) ?? 0,
      };
    });
  });
}
