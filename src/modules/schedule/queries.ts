import type { Prisma } from "@/generated/prisma/client";
import type { BusinessHours } from "@/modules/company/business-hours";
import { employeesByIds, employeesInRange, membershipsByIds } from "@/modules/team";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { APPOINTMENT } from "@/platform/transitions";
import { dateInZone } from "@/platform/time/zones";
import { missingSkills, requirementsOf, shiftPlan, skillsOf, teamFor } from "./availability";
import { visitFits } from "./conflicts";
import { afterLastDay, freeSlots, type Busy } from "./free-time";
import { travelAt, type TravelFit } from "./travel";
import { FALLBACK_DURATION_MINUTES, HIDDEN_TIME_OFF_KIND, LIST_PERIOD_MAX_DAYS, SLOT_LIMIT, TIME_OFF_KIND_PERMISSION, visitStepRefusal } from "./rules";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import { pageSize } from "@/platform/paging";

// Reads of visits, time off and free times for docs/api/graphql/staff/01-mvp.graphql, in the shape of the schema.
// "Own" for a specialist: the visits of their employee. A member limited to locations sees the visits there.

const NO_ONE = "00000000-0000-0000-0000-000000000000";

/** Visits that still take the time of their employees. A hold counts only until it expires. */
export const OPEN_STATUSES = ["held", "scheduled", "en_route", "arrived", "in_progress"];

/** Events of a visit that people send through an operation, with the permission of each. */
const VISIT_EVENT_PERMISSIONS: Record<string, string> = {
  confirmed: "schedule.manage",
  rescheduled: "schedule.manage",
  reassigned: "schedule.manage",
  cancelled: "schedule.manage",
  departed: "work.perform",
  arrived: "work.perform",
  started: "work.perform",
  finished: "work.perform",
  return_needed: "work.perform",
  customer_absent: "work.perform",
};

export const VISIT_INCLUDE = {
  address: true,
  location: true,
  // The lead first: all assignments of a visit are written at the same moment, so the time alone gives no order.
  assignments: { orderBy: [{ isLead: "desc" }, { createdAt: "asc" }], select: { employeeId: true } },
} satisfies Prisma.AppointmentInclude;
export type VisitRow = Prisma.AppointmentGetPayload<{ include: typeof VISIT_INCLUDE }>;

/** Visits in the range of a filter. */
export function visitsInRange(filter: ScopeFilter): Prisma.AppointmentWhereInput {
  return {
    AND: [
      filter.scope === "OWN" ? { assignments: { some: { employeeId: filter.employeeId ?? NO_ONE } } } : {},
      filter.locationIds !== null ? { locationId: { in: [...filter.locationIds] } } : {},
    ],
  };
}

/**
 * What the orders module gives to visits: orders by id in the shape of the schema. Orders read the visits of each
 * order, so they register here when they load, instead of being imported back.
 */
export type OrdersByIds = (tx: Transaction, context: RequestContext, ids: readonly string[]) => Promise<Map<string, unknown>>;
let ordersByIds: OrdersByIds | null = null;
let orderRange: ((filter: ScopeFilter) => Prisma.SalesOrderWhereInput) | null = null;

/** Called once by src/modules/orders: orders by id, and the range of orders. */
export function linkVisitOrders(read: OrdersByIds, inRange: (filter: ScopeFilter) => Prisma.SalesOrderWhereInput): void {
  ordersByIds = read;
  orderRange = inRange;
}

/** Orders in the range of a filter, as src/modules/orders defines it. */
export function ordersInRange(filter: ScopeFilter): Prisma.SalesOrderWhereInput {
  if (!orderRange) throw new Error("src/modules/orders is not loaded, so visits cannot check their order.");
  return orderRange(filter);
}

/** The events this person may send to a visit in its status, without the steps that the visit itself refuses. */
function allowedEvents(row: { status: string; kind: string; assignments: unknown[] }, context: RequestContext): string[] {
  const events = new Set(APPOINTMENT.rows.filter((entry) => entry.from === row.status).map((entry) => entry.event));
  return [...events].filter(
    (event) => VISIT_EVENT_PERMISSIONS[event] && context.can(VISIT_EVENT_PERMISSIONS[event]) && !visitStepRefusal(event, { kind: row.kind, employees: row.assignments.length }),
  );
}

/**
 * Visits in the shape of the schema. `orders` are the orders when the caller has them already, as the orders module
 * does: reading the order of each visit there again would never end.
 */
/** A visit in the shape of the schema. */
export type Visit = Omit<VisitRow, "kind" | "status"> & {
  kind: string;
  status: string;
  allowedEvents: string[];
  order: unknown;
  assignees: unknown[];
  followUpOf: Visit | null;
  conflicts: string[];
  travelMinutesAfter: number | null;
  travelChecked: boolean;
};

export async function visitsOf(tx: Transaction, context: RequestContext, rows: VisitRow[], options: { orders?: Map<string, unknown> } = {}): Promise<Visit[]> {
  if (rows.length === 0) return [];
  const employees = await employeesByIds(
    tx,
    context,
    rows.flatMap((row) => row.assignments.map((assignment) => assignment.employeeId)),
  );
  const orderIds = [...new Set(rows.flatMap((row) => (row.orderId ? [row.orderId] : [])))];
  const orders = options.orders ?? (ordersByIds && context.can("order.read") ? await ordersByIds(tx, context, orderIds) : new Map<string, unknown>());
  const followUps = rows.flatMap((row) => (row.followUpOfId ? [row.followUpOfId] : []));
  // The earlier visit shows only if the reader may see it, in their range of schedule.read, as `appointment` would.
  const seen = followUps.length > 0 && context.can("schedule.read") ? visitsInRange(scopeFilter(context, "schedule.read")) : null;
  const earlier = seen ? await tx.appointment.findMany({ where: { AND: [{ id: { in: followUps } }, seen] }, include: VISIT_INCLUDE }) : [];
  const shapedEarlier: Map<string, Visit> = new Map((await visitsOf(tx, context, earlier, { orders })).map((visit) => [visit.id, visit]));
  // Why each visit no longer fits, and its travel to the next one (PILOT-B6).
  const fits = await visitFits(tx, context, rows);
  return rows.map((row) => ({
    ...row,
    kind: row.kind.toUpperCase(),
    status: row.status.toUpperCase(),
    allowedEvents: allowedEvents(row, context),
    order: row.orderId ? (orders.get(row.orderId) ?? null) : null,
    assignees: row.assignments.map((assignment) => employees.get(assignment.employeeId)).filter((employee) => employee !== undefined),
    followUpOf: row.followUpOfId ? (shapedEarlier.get(row.followUpOfId) ?? null) : null,
    conflicts: fits.get(row.id)?.conflicts ?? [],
    travelMinutesAfter: fits.get(row.id)?.travelMinutesAfter ?? null,
    travelChecked: fits.get(row.id)?.travelChecked ?? true,
  }));
}

/** The visits of orders, in the shape of the schema, by order id. The orders module shows them on each order. */
export async function visitsOfOrders(tx: Transaction, context: RequestContext, orders: Map<string, unknown>): Promise<Map<string, unknown[]>> {
  const byOrder = new Map<string, unknown[]>([...orders.keys()].map((id) => [id, []]));
  if (orders.size === 0 || !context.can("schedule.read")) return byOrder;
  const rows = await tx.appointment.findMany({
    where: { AND: [{ orderId: { in: [...orders.keys()] } }, visitsInRange(scopeFilter(context, "schedule.read"))] },
    include: VISIT_INCLUDE,
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  for (const visit of await visitsOf(tx, context, rows, { orders })) byOrder.get(visit.orderId!)!.push(visit);
  return byOrder;
}

function period(value: unknown): { from: Date; to: Date } {
  const { from, to } = value as { from: Date | string; to: Date | string };
  const range = { from: new Date(from), to: new Date(to) };
  if (Number.isNaN(range.from.getTime()) || Number.isNaN(range.to.getTime()) || range.to <= range.from) throw new AppError("VALIDATION", "The period ends before it starts.");
  return range;
}

/** A period for a list without pages: at most LIST_PERIOD_MAX_DAYS long. */
export function shortPeriod(value: unknown): { from: Date; to: Date } {
  const range = period(value);
  if (range.to.getTime() - range.from.getTime() > LIST_PERIOD_MAX_DAYS * DAY_MS) throw new AppError("VALIDATION", `The period is longer than ${LIST_PERIOD_MAX_DAYS} days.`);
  return range;
}

export function ids(value: unknown, what: string): string[] | null {
  if (value == null) return null;
  const list = (value as unknown[]).map(String);
  if (!list.every(isUuid)) throw new AppError("VALIDATION", `An id of ${what} is not valid.`);
  return list;
}

/** `appointments`: visits that overlap a period, earliest first. */
export async function readAppointments(context: RequestContext, args: Record<string, unknown>, options: { countOnly?: boolean } = {}) {
  const filter = scopeFilter(context, "schedule.read");
  const range = period(args.period);
  const first = pageSize(args.first);
  const after = args.after == null ? null : String(args.after);
  if (after !== null && !isUuid(after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  const employeeIds = ids(args.employeeIds, "an employee");
  const locationId = args.locationId == null ? null : String(args.locationId);
  if (locationId !== null && !isUuid(locationId)) throw new AppError("VALIDATION", "The location id is not valid.");
  const statuses = (args.status as string[] | null | undefined)?.map((status) => status.toLowerCase()) ?? null;
  const where: Prisma.AppointmentWhereInput = {
    AND: [
      visitsInRange(filter),
      { startsAt: { lt: range.to }, endsAt: { gt: range.from } },
      employeeIds ? { assignments: { some: { employeeId: { in: employeeIds } } } } : {},
      locationId ? { locationId } : {},
      statuses ? { status: { in: statuses } } : {},
    ],
  };
  return withTenant(context.tenantId, async (tx) => {
    // The week on the start page asks for the count of each day alone; reading the visits for it cost about 40 statements a day.
    if (options.countOnly) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: await tx.appointment.count({ where }) };
    const rows = await tx.appointment.findMany({
      where,
      include: VISIT_INCLUDE,
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const nodes = await visitsOf(tx, context, rows.slice(0, first));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.appointment.count({ where }) };
  });
}

/** One visit in the range, or null. */
export async function readAppointment(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "schedule.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.appointment.findFirst({ where: { AND: [{ id }, visitsInRange(filter)] }, include: VISIT_INCLUDE });
    return row ? (await visitsOf(tx, context, [row]))[0] : null;
  });
}

/**
 * Time off in the shape of the schema. The kind shows only for employees in the range of shift.manage; others get
 * `absent`. Cost: one more read of the employees, for a reader with shift.manage.
 */
export async function timeOffOf(tx: Transaction, context: RequestContext, rows: Prisma.TimeOffGetPayload<object>[]) {
  const employees = await employeesByIds(
    tx,
    context,
    rows.map((row) => row.employeeId),
  );
  const approvers = await membershipsByIds(
    tx,
    context,
    rows.map((row) => row.approvedBy),
  );
  // The kind, such as sick leave, is health data: only for employees whom the reader manages, in the range of
  // shift.manage, not for everyone whom they may see.
  const managed = context.can(TIME_OFF_KIND_PERMISSION)
    ? new Set(
        (
          await tx.employee.findMany({
            where: { AND: [{ id: { in: [...new Set(rows.map((row) => row.employeeId))] } }, employeesInRange(scopeFilter(context, TIME_OFF_KIND_PERMISSION))] },
            select: { id: true },
          })
        ).map((employee) => employee.id),
      )
    : new Set<string>();
  return rows.map((row) => ({
    ...row,
    kind: managed.has(row.employeeId) ? row.kind : HIDDEN_TIME_OFF_KIND,
    employee: employees.get(row.employeeId),
    approvedBy: row.approvedBy ? (approvers.get(row.approvedBy) ?? null) : null,
  }));
}

/** `timeOff`: time off that overlaps a period, of the employees in the range of schedule.read. */
export async function readTimeOff(context: RequestContext, args: Record<string, unknown>) {
  const filter = scopeFilter(context, "schedule.read");
  const range = shortPeriod(args.period);
  const employeeIds = ids(args.employeeIds, "an employee");
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.timeOff.findMany({
      where: {
        AND: [
          { startsAt: { lt: range.to }, endsAt: { gt: range.from }, decision: { not: "rejected" } },
          employeeIds ? { employeeId: { in: employeeIds } } : {},
          { employee: employeesInRange(filter) },
        ],
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    });
    return timeOffOf(tx, context, rows);
  });
}

/**
 * The times when employees are not free in a period: blocking visits and valid holds, and time off. A visit that is
 * being moved does not count. Cost: two queries.
 */
export async function busyTimes(tx: Transaction, input: { employeeIds: readonly string[]; from: Date; to: Date; now: Date; except?: string | null }): Promise<Busy[]> {
  if (input.employeeIds.length === 0) return [];
  const visits = await tx.$queryRaw<{ employee_id: string; from: Date; to: Date }[]>`
    select a.employee_id, lower(a.period) as "from", upper(a.period) as "to"
    from appointment_assignment a join appointment v on v.id = a.appointment_id
    where a.is_blocking and a.employee_id = any(${[...input.employeeIds]}::uuid[])
      and a.period && tstzrange(${input.from}, ${input.to}, '[)')
      and not (v.status = 'held' and v.hold_expires_at <= ${input.now})
      and v.id <> ${input.except ?? NO_ONE}::uuid`;
  const away = await tx.timeOff.findMany({
    where: { employeeId: { in: [...input.employeeIds] }, startsAt: { lt: input.to }, endsAt: { gt: input.from }, decision: { not: "rejected" } },
    select: { employeeId: true, startsAt: true, endsAt: true },
  });
  return [
    ...visits.map((visit) => ({ employeeId: visit.employee_id, from: visit.from.getTime(), to: visit.to.getTime(), visit: true })),
    ...away.map((entry) => ({ employeeId: entry.employeeId, from: entry.startsAt.getTime(), to: entry.endsAt.getTime() })),
  ];
}

/** The duration of services: the sum of their durations, each counted once whatever the quantity (MVP-B7). */
export async function durationOf(tx: Transaction, catalogItemIds: readonly string[]): Promise<number> {
  const items = await tx.catalogItem.findMany({ where: { id: { in: [...new Set(catalogItemIds)] } }, select: { id: true, durationMinutes: true } });
  const byId = new Map(items.map((item) => [item.id, item.durationMinutes ?? 0]));
  const total = catalogItemIds.reduce((sum, id) => sum + (byId.get(id) ?? 0), 0);
  return total > 0 ? total : FALLBACK_DURATION_MINUTES;
}

/** The longest travel from the visit before among these employees, as `Slot.travelMinutes` shows it; null without any. */
function longestTravel(travel: (employeeId: string, startsAt: Date, endsAt: Date) => TravelFit, employeeIds: readonly string[], startsAt: Date, endsAt: Date): number | null {
  const minutes = Math.max(0, ...employeeIds.map((employeeId) => travel(employeeId, startsAt, endsAt).beforeMinutes ?? 0));
  return minutes > 0 ? minutes : null;
}

/**
 * `slots`: at most 50 free starts in steps of 15 minutes, from now on, earliest first, with the employees who are free
 * for the whole duration. Working time is the shifts in a week with a shift, else the opening hours. With skills that
 * the services need, a start lists those who can do it alone, or else in `team` the group that must come together
 * (PILOT-B6). An employee whose travel from the visit before or to the visit after does not fit is left out of that
 * start, as the hold would refuse it (#707). Cost: nine queries and geocoderSetUp.
 */
export async function readSlots(context: RequestContext, args: Record<string, unknown>) {
  // The free times of the employees in the reader's range of schedule.read, as `appointments` and `timeOff` show them:
  // a specialist sees only their own, a member of some locations only those.
  const filter = scopeFilter(context, "schedule.read");
  const search = args.search as {
    catalogItemIds: string[];
    locationId?: string | null;
    addressId?: string | null;
    employeeId?: string | null;
    appointmentId?: string | null;
    period: unknown;
    durationMinutes?: number | null;
  };
  const range = shortPeriod(search.period);
  if (search.durationMinutes != null && search.durationMinutes <= 0) throw new AppError("VALIDATION", "The duration must be more than zero.");
  for (const id of [...search.catalogItemIds, search.locationId, search.addressId, search.employeeId, search.appointmentId]) {
    if (id != null && !isUuid(id)) throw new AppError("VALIDATION", "An id is not valid.");
  }
  return withTenant(context.tenantId, async (tx) => {
    // Without a location: the oldest one in the reader's range, not the oldest of the company, which may be outside it.
    const location = search.locationId
      ? await tx.location.findFirst({ where: { id: search.locationId, archivedAt: null } })
      : await tx.location.findFirst({ where: { archivedAt: null, ...(filter.locationIds !== null ? { id: { in: [...filter.locationIds] } } : {}) }, orderBy: { createdAt: "asc" } });
    if (!location || (filter.locationIds !== null && !filter.locationIds.includes(location.id))) return [];
    // Days are days of the location: an employee works to the end of their last day there, not to midnight UTC.
    const today = dateInZone(context.now, location.timeZone);
    const employees = await tx.employee.findMany({
      where: {
        AND: [
          search.employeeId ? { id: search.employeeId } : {},
          { OR: [{ leftOn: null }, { leftOn: { gte: new Date(`${today}T00:00:00Z`) } }] },
          employeesInRange(filter, [location.id]),
        ],
      },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
    });
    const minutes = search.durationMinutes ?? (await durationOf(tx, search.catalogItemIds));
    const busy = await busyTimes(tx, {
      employeeIds: employees.map((employee) => employee.id),
      from: range.from,
      to: new Date(range.to.getTime() + minutes * MINUTE_MS),
      now: context.now,
      except: search.appointmentId,
    });
    // After the last day an employee has no time, from the next day on, as booking checks it (employee_left).
    for (const employee of employees) {
      if (employee.leftOn) busy.push({ employeeId: employee.id, from: afterLastDay(employee.leftOn, location.timeZone).getTime(), to: Number.POSITIVE_INFINITY });
    }
    const employeeIds = employees.map((employee) => employee.id);
    const plan = await shiftPlan(tx, { employeeIds, locationId: location.id, zone: location.timeZone, from: range.from, to: range.to });
    const needed = await requirementsOf(tx, search.catalogItemIds);
    const skills = await skillsOf(tx, employeeIds, [...needed.keys()]);
    const names = new Map(employees.map((employee) => [employee.id, employee.fullName]));
    // Visits of each employee on each day of the location, to choose the team with the fewest.
    const visitsOn = new Map<string, number>();
    for (const entry of busy) {
      if (!entry.visit) continue;
      const key = `${entry.employeeId} ${dateInZone(new Date(entry.from), location.timeZone)}`;
      visitsOn.set(key, (visitsOn.get(key) ?? 0) + 1);
    }
    // Travel from the visit before on the same day to the place of the search, and on to the visit after (#707).
    const travel = await travelAt(tx, context, { addressId: search.addressId ?? null, locationId: location.id, employeeIds, from: range.from, to: range.to, exceptId: search.appointmentId ?? null });
    const durationMs = minutes * MINUTE_MS;
    const teams = new Map<string, string[] | null>();
    const found = freeSlots({
      hours: location.businessHours as BusinessHours,
      zone: location.timeZone,
      from: range.from,
      to: range.to,
      earliest: context.now,
      durationMinutes: minutes,
      employeeIds,
      busy,
      limit: SLOT_LIMIT,
      plan,
      choose: (all, startsAt) => {
        const endsAt = new Date(startsAt.getTime() + durationMs);
        const free = all.filter((employeeId) => travel(employeeId, startsAt, endsAt).fits);
        if (free.length === 0) return null;
        if (needed.size === 0) return { employeeIds: free, team: [] };
        const alone = free.filter((employeeId) => missingSkills(needed, [employeeId], skills).length === 0);
        if (alone.length > 0) return { employeeIds: alone, team: [] };
        const day = dateInZone(startsAt, location.timeZone);
        // The same free people on the same day choose the same team: most starts of a day ask the same question.
        const key = `${day} ${free.join(",")}`;
        if (!teams.has(key)) {
          const people = free.map((employeeId) => ({ id: employeeId, name: names.get(employeeId) ?? "", visits: visitsOn.get(`${employeeId} ${day}`) ?? 0 }));
          teams.set(key, teamFor(needed, people, skills));
        }
        const team = teams.get(key)!;
        return team ? { employeeIds: [], team } : null;
      },
    });
    const shaped = await employeesByIds(tx, context, employeeIds);
    return found.map((slot) => ({
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      employees: slot.employeeIds.map((id) => shaped.get(id)),
      team: slot.team.map((id) => shaped.get(id)),
      travelMinutes: longestTravel(travel, [...slot.employeeIds, ...slot.team], slot.startsAt, slot.endsAt),
    }));
  });
}
