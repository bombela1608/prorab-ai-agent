import { ATTENTION_MAX, type AttentionPart } from "@/modules/reports/parts";
import { scopeFilter } from "@/platform/permissions";
import { OPEN_STATUSES, visitsInRange } from "./queries";

// The part of visits in "Needs attention" (PILOT-F7): open visits of the next VISIT_DAYS days that no longer fit. A
// visit no longer fits when an employee on it has time off over it, since that time off was entered, or when no
// employee is on it any more, since the visit last changed.

/** How far ahead visits are looked at. */
const VISIT_DAYS = 30;
const DAY_MS = 86_400_000;
/**
 * Most visits read. The query already keeps only visits without an employee or with an employee who is away in the
 * window; this cap bounds the cost when one long time off covers many visits. The earliest visits are read first.
 */
const VISITS_READ_MAX = 200;

export const visitsThatNoLongerFit: AttentionPart = async (tx, context, filter) => {
  if (!context.can("schedule.read")) return [];
  const until = new Date(context.now.getTime() + VISIT_DAYS * DAY_MS);
  const awayInWindow = { endsAt: { gt: context.now }, startsAt: { lt: until }, decision: { not: "rejected" } };
  const visits = await tx.appointment.findMany({
    where: {
      AND: [
        visitsInRange(scopeFilter(context, "schedule.read")),
        { status: { in: OPEN_STATUSES }, endsAt: { gt: context.now }, startsAt: { lt: until } },
        filter.locationId ? { locationId: filter.locationId } : {},
        // Only visits that may not fit: the exact overlap with the time off is checked below.
        { OR: [{ assignments: { none: {} } }, { assignments: { some: { employee: { timeOff: { some: awayInWindow } } } } }] },
      ],
    },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      updatedAt: true,
      assignments: { select: { employeeId: true } },
      order: { select: { number: true } },
      address: { select: { customer: { select: { displayName: true } } } },
      location: { select: { name: true } },
    },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: VISITS_READ_MAX,
  });
  const employeeIds = [...new Set(visits.flatMap((visit) => visit.assignments.map((assignment) => assignment.employeeId)))];
  const away = employeeIds.length
    ? await tx.timeOff.findMany({
        where: { employeeId: { in: employeeIds }, ...awayInWindow },
        select: { employeeId: true, startsAt: true, endsAt: true, createdAt: true },
      })
    : [];
  const found = visits.flatMap((visit) => {
    const over = away.filter(
      (entry) => visit.assignments.some((assignment) => assignment.employeeId === entry.employeeId) && entry.startsAt < visit.endsAt && entry.endsAt > visit.startsAt,
    );
    const since = over.length ? new Date(Math.min(...over.map((entry) => entry.createdAt.getTime()))) : visit.assignments.length === 0 ? visit.updatedAt : null;
    return since ? [{ reason: "VISIT_CONFLICT" as const, subject: { type: "APPOINTMENT", id: visit.id, label: visit.order?.number ?? visit.address?.customer.displayName ?? visit.location.name }, since }] : [];
  });
  return found.sort((a, b) => a.since.getTime() - b.since.getTime()).slice(0, ATTENTION_MAX);
};
