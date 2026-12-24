import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { geocoderSetUp, type Position } from "@/platform/geocoder";
import { MINUTE_MS } from "@/platform/time/units";
import { dateInZone } from "@/platform/time/zones";

// Travel between the visits of one employee on one day (PILOT-B6). The way to the first visit of the day and from the
// last one is not counted. The travel after a visit is part of appointment_assignment.period, so the exclusion
// constraint of the database also keeps it; it ends at the latest when the next visit starts.

/** Speed of travel on the straight line between two positions. */
export const TRAVEL_SPEED_KMH = 35;
/** The shortest travel between two places that are not the same. */
export const TRAVEL_MIN_MINUTES = 10;
/** Travel to or from a place whose position is not known, such as an address that the worker has not looked up yet. */
export const TRAVEL_UNKNOWN_MINUTES = 30;

/**
 * What travel needs from the request: the company, whose geocoder decides how an unknown position counts, and the
 * clock, which decides whether a hold still takes its time. A CommandScope is one.
 */
export interface TravelScope {
  tenantId: string;
  now: Date;
}

/** The rule of one request: the clock, and the minutes of travel to a place without a position, null if not checked. */
interface Rule {
  now: Date;
  unknownMinutes: number | null;
}

/**
 * While no geocoder is set up, no address has a position. Travel between two places is then unknown: it is not
 * checked and takes no time, and the calendar says so (PILOT-B6, decided 2026-12-22). Cost: geocoderSetUp.
 */
async function ruleOf(scope: TravelScope): Promise<Rule> {
  return { now: scope.now, unknownMinutes: (await geocoderSetUp(scope.tenantId)) ? TRAVEL_UNKNOWN_MINUTES : null };
}

const EARTH_RADIUS_KM = 6371;
const MINUTES_PER_HOUR = 60;

/**
 * Where a visit happens. `key` names the place, so two visits at the same address need no travel; it is null for a
 * remote visit, which needs no travel at all.
 */
export interface Place {
  key: string | null;
  position: Position | null;
}

/** A visit as travel sees it: its time, its place and the time zone of its location, which decides its day. */
export interface Stop {
  id: string;
  startsAt: Date;
  endsAt: Date;
  place: Place;
  timeZone: string;
}

/** The distance in km on the straight line, on a sphere of the mean radius of the earth. */
export function distanceKm(a: Position, b: Position): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Minutes to travel from one place to another: none at the same place or for a remote visit. To or from a place without
 * a position `unknownMinutes`, where null means the travel is not known.
 */
export function travelMinutes(from: Place, to: Place, unknownMinutes: number | null = TRAVEL_UNKNOWN_MINUTES): number | null {
  if (from.key === null || to.key === null || from.key === to.key) return 0;
  if (!from.position || !to.position) return unknownMinutes;
  return Math.max(TRAVEL_MIN_MINUTES, Math.ceil((distanceKm(from.position, to.position) / TRAVEL_SPEED_KMH) * MINUTES_PER_HOUR));
}

/** True if the two visits start on the same day, in the time zone of the location of the first. */
export function sameDay(a: Stop, b: Stop): boolean {
  return dateInZone(a.startsAt, a.timeZone) === dateInZone(b.startsAt, a.timeZone);
}

/**
 * The minutes needed and free between a visit and the next one, or null when they are on two days. The minutes needed
 * are null when the travel is not known.
 */
export function gap(from: Stop, to: Stop, unknownMinutes: number | null = TRAVEL_UNKNOWN_MINUTES): { neededMinutes: number | null; freeMinutes: number } | null {
  if (!sameDay(from, to)) return null;
  return { neededMinutes: travelMinutes(from.place, to.place, unknownMinutes), freeMinutes: Math.floor((to.startsAt.getTime() - from.endsAt.getTime()) / MINUTE_MS) };
}

/** The end of the period of a visit: after its travel to the next visit of the day, at the latest when that one starts. */
export function periodEnd(visit: Stop, next: Stop | undefined, unknownMinutes: number | null = TRAVEL_UNKNOWN_MINUTES): Date {
  const between = next ? gap(visit, next, unknownMinutes) : null;
  if (!next || !between || between.neededMinutes === null) return visit.endsAt;
  const end = visit.endsAt.getTime() + between.neededMinutes * MINUTE_MS;
  return new Date(Math.max(visit.endsAt.getTime(), Math.min(end, next.startsAt.getTime())));
}

interface StopRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  kind: string;
  address_id: string | null;
  location_id: string;
  longitude: number | null;
  latitude: number | null;
  time_zone: string;
}

const placeOfRow = (row: { kind: string; address_id: string | null; location_id: string; longitude: number | null; latitude: number | null }): Place => {
  const position = row.longitude === null || row.latitude === null ? null : { latitude: row.latitude, longitude: row.longitude };
  if (row.kind === "on_site") return { key: row.address_id ? `address:${row.address_id}` : null, position };
  if (row.kind === "on_premises") return { key: `location:${row.location_id}`, position };
  return { key: null, position: null };
};

const stopOfRow = (row: StopRow): Stop => ({ id: row.id, startsAt: row.starts_at, endsAt: row.ends_at, place: placeOfRow(row), timeZone: row.time_zone });

/** A visit that is planned and not saved yet, or saved, by its kind, address and location. */
export interface PlannedVisit {
  /** The id of the visit when it exists, so it is not its own neighbour. */
  id?: string | null;
  kind: string;
  addressId?: string | null;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
}

/** The place and the day of a visit that may not be saved yet. Cost: one query. */
export async function stopOf(tx: Transaction, visit: PlannedVisit): Promise<Stop> {
  const kind = visit.kind.toLowerCase();
  const [row] = await tx.$queryRaw<{ longitude: number | null; latitude: number | null; time_zone: string }[]>`
    select
      case when ${kind} = 'on_site' then ca.geo[0] when ${kind} = 'on_premises' then l.geo[0] end as longitude,
      case when ${kind} = 'on_site' then ca.geo[1] when ${kind} = 'on_premises' then l.geo[1] end as latitude,
      l.time_zone
    from location l left join customer_address ca on ca.id = ${visit.addressId ?? null}::uuid
    where l.id = ${visit.locationId}::uuid`;
  const place = placeOfRow({ kind, address_id: visit.addressId ?? null, location_id: visit.locationId, longitude: row?.longitude ?? null, latitude: row?.latitude ?? null });
  return { id: visit.id ?? "", startsAt: visit.startsAt, endsAt: visit.endsAt, place, timeZone: row?.time_zone ?? "UTC" };
}

/** One question for neighbours: the employee, the time to look around, and the visit to leave out. */
export interface Around {
  key: string;
  employeeId: string;
  startsAt: Date;
  endsAt: Date;
  exceptId: string | null;
}

/**
 * The visits of each employee right before and right after a time, of any day, that still take their time. A hold whose
 * time is over is left out, also before its timer has run. Cost: one query for all questions.
 */
export async function neighbours(tx: Transaction, questions: readonly Around[], now: Date): Promise<Map<string, { previous?: Stop; next?: Stop }>> {
  const found = new Map<string, { previous?: Stop; next?: Stop }>(questions.map((question) => [question.key, {}]));
  if (questions.length === 0) return found;
  const rows = await tx.$queryRaw<(StopRow & { key: string; side: "previous" | "next" })[]>`
    select q.key, nb.*
    from unnest(${questions.map((q) => q.key)}::text[], ${questions.map((q) => q.employeeId)}::uuid[], ${questions.map((q) => q.startsAt)}::timestamptz[],
                ${questions.map((q) => q.endsAt)}::timestamptz[], ${questions.map((q) => q.exceptId)}::uuid[]) as q(key, employee_id, starts_at, ends_at, except_id)
    cross join lateral (
      (select 'previous'::text as side, ap.id, ap.starts_at, ap.ends_at, ap.kind, ap.address_id, ap.location_id,
         case when ap.kind = 'on_site' then ca.geo[0] when ap.kind = 'on_premises' then l.geo[0] end as longitude,
         case when ap.kind = 'on_site' then ca.geo[1] when ap.kind = 'on_premises' then l.geo[1] end as latitude, l.time_zone
       from appointment_assignment a join appointment ap on ap.id = a.appointment_id join location l on l.id = ap.location_id
       left join customer_address ca on ca.id = ap.address_id
       where a.employee_id = q.employee_id and a.is_blocking and ap.id is distinct from q.except_id and ap.ends_at <= q.starts_at
         and not (ap.status = 'held' and ap.hold_expires_at <= ${now})
       order by ap.ends_at desc limit 1)
      union all
      (select 'next'::text as side, ap.id, ap.starts_at, ap.ends_at, ap.kind, ap.address_id, ap.location_id,
         case when ap.kind = 'on_site' then ca.geo[0] when ap.kind = 'on_premises' then l.geo[0] end as longitude,
         case when ap.kind = 'on_site' then ca.geo[1] when ap.kind = 'on_premises' then l.geo[1] end as latitude, l.time_zone
       from appointment_assignment a join appointment ap on ap.id = a.appointment_id join location l on l.id = ap.location_id
       left join customer_address ca on ca.id = ap.address_id
       where a.employee_id = q.employee_id and a.is_blocking and ap.id is distinct from q.except_id and ap.starts_at >= q.ends_at
         and not (ap.status = 'held' and ap.hold_expires_at <= ${now})
       order by ap.starts_at asc limit 1)
    ) nb`;
  for (const row of rows) found.get(row.key)![row.side] = stopOfRow(row);
  return found;
}

/**
 * Why a visit at this time leaves its employees too little time to travel from the visit before or to the visit after
 * on the same day, or null. Answers GUARD_FAILED `travel_time` with the minutes needed and free (docs/api/README.md).
 * Cost: two queries.
 */
export async function travelProblem(tx: Transaction, scope: TravelScope, visit: PlannedVisit, employeeIds: readonly string[]): Promise<UserError | null> {
  const rule = await ruleOf(scope);
  const self = await stopOf(tx, visit);
  const around = await neighbours(
    tx,
    employeeIds.map((employeeId) => ({ key: employeeId, employeeId, startsAt: visit.startsAt, endsAt: visit.endsAt, exceptId: visit.id ?? null })),
    rule.now,
  );
  for (const { previous, next } of around.values()) {
    for (const between of [previous ? gap(previous, self, rule.unknownMinutes) : null, next ? gap(self, next, rule.unknownMinutes) : null]) {
      if (between && between.neededMinutes !== null && between.neededMinutes > between.freeMinutes) {
        return { code: "GUARD_FAILED", reason: "travel_time", message: "There is too little time to travel.", details: between };
      }
    }
  }
  return null;
}

/**
 * The visits right before a time for each employee, of any day: their periods may have to change when a visit is added
 * there or leaves. Cost: one query.
 */
export async function visitsBefore(tx: Transaction, now: Date, employeeIds: readonly string[], at: { startsAt: Date; endsAt: Date }, exceptId: string | null): Promise<string[]> {
  const around = await neighbours(tx, employeeIds.map((employeeId) => ({ key: employeeId, employeeId, ...at, exceptId })), now);
  return [...new Set([...around.values()].flatMap(({ previous }) => (previous ? [previous.id] : [])))];
}

/**
 * Sets the period of each blocking assignment of these visits to the visit and its travel to the next visit of the day
 * of that employee. A period only ends earlier or later; no visit moves. Call it after every change of visits, in the
 * same transaction, for the changed visit and the visits before its old and new time. Cost: three queries per visit.
 */
export async function settlePeriods(tx: Transaction, scope: TravelScope, visitIds: readonly string[]): Promise<void> {
  const rule = await ruleOf(scope);
  for (const visitId of [...new Set(visitIds)]) {
    const assignments = await tx.$queryRaw<{ id: string; employee_id: string }[]>`select id, employee_id from appointment_assignment where appointment_id = ${visitId}::uuid and is_blocking`;
    if (assignments.length === 0) continue;
    const visit = await tx.appointment.findUniqueOrThrow({ where: { id: visitId }, select: { id: true, kind: true, addressId: true, locationId: true, startsAt: true, endsAt: true } });
    const self = await stopOf(tx, visit);
    const around = await neighbours(
      tx,
      assignments.map((row) => ({ key: row.id, employeeId: row.employee_id, startsAt: visit.startsAt, endsAt: visit.endsAt, exceptId: visit.id })),
      rule.now,
    );
    for (const row of assignments) {
      const end = periodEnd(self, around.get(row.id)?.next, rule.unknownMinutes);
      await tx.$executeRaw`update appointment_assignment set period = tstzrange(${visit.startsAt}, ${end}, '[)') where id = ${row.id}::uuid and upper(period) <> ${end}`;
    }
  }
}

/** Makes the periods of these visits as short as the visits, before a visit is added after them. Cost: one update. */
export async function shortenPeriods(tx: Transaction, visitIds: readonly string[]): Promise<void> {
  if (visitIds.length === 0) return;
  await tx.$executeRaw`
    update appointment_assignment a set period = tstzrange(ap.starts_at, ap.ends_at, '[)')
    from appointment ap where ap.id = a.appointment_id and a.appointment_id = any(${[...visitIds]}::uuid[]) and a.is_blocking`;
}

/** What the calendar shows about the travel of a visit. */
export interface TravelFacts {
  /** Minutes to the next visit of the same day, by the employee of the visit with the longest way. Null without one. */
  minutesAfter: number | null;
  /** True if travel to the next visit or from the one before does not fit, for any employee of the visit. */
  tooShort: boolean;
  /** False if the travel to the next visit or from the one before is not known, because no geocoder is set up. */
  checked: boolean;
}

/**
 * The travel of visits, read as they are now: the minutes to the next visit and whether travel fits. Only visits that
 * still take time are judged; another visit has none. Cost: two queries for all visits.
 */
export async function travelFacts(
  tx: Transaction,
  scope: TravelScope,
  visits: readonly { id: string; kind: string; addressId: string | null; locationId: string; startsAt: Date; endsAt: Date }[],
): Promise<Map<string, TravelFacts>> {
  const facts = new Map<string, TravelFacts>(visits.map((visit) => [visit.id, { minutesAfter: null, tooShort: false, checked: true }]));
  if (visits.length === 0) return facts;
  const rule = await ruleOf(scope);
  const ids = visits.map((visit) => visit.id);
  const places = await tx.$queryRaw<{ id: string; longitude: number | null; latitude: number | null; time_zone: string; employee_id: string; assignment_id: string }[]>`
    select ap.id, a.id as assignment_id, a.employee_id,
      case when ap.kind = 'on_site' then ca.geo[0] when ap.kind = 'on_premises' then l.geo[0] end as longitude,
      case when ap.kind = 'on_site' then ca.geo[1] when ap.kind = 'on_premises' then l.geo[1] end as latitude, l.time_zone
    from appointment ap join appointment_assignment a on a.appointment_id = ap.id and a.is_blocking join location l on l.id = ap.location_id
    left join customer_address ca on ca.id = ap.address_id
    where ap.id = any(${ids}::uuid[]) and not (ap.status = 'held' and ap.hold_expires_at <= ${rule.now})`;
  const byId = new Map(visits.map((visit) => [visit.id, visit]));
  const around = await neighbours(
    tx,
    places.map((row) => ({ key: row.assignment_id, employeeId: row.employee_id, startsAt: byId.get(row.id)!.startsAt, endsAt: byId.get(row.id)!.endsAt, exceptId: row.id })),
    rule.now,
  );
  for (const row of places) {
    const visit = byId.get(row.id)!;
    const self: Stop = {
      id: visit.id,
      startsAt: visit.startsAt,
      endsAt: visit.endsAt,
      place: placeOfRow({ kind: visit.kind.toLowerCase(), address_id: visit.addressId, location_id: visit.locationId, longitude: row.longitude, latitude: row.latitude }),
      timeZone: row.time_zone,
    };
    const { previous, next } = around.get(row.assignment_id) ?? {};
    const after = next ? gap(self, next, rule.unknownMinutes) : null;
    const before = previous ? gap(previous, self, rule.unknownMinutes) : null;
    const fact = facts.get(visit.id)!;
    if (after?.neededMinutes != null) fact.minutesAfter = Math.max(fact.minutesAfter ?? 0, after.neededMinutes);
    if (after?.neededMinutes === null || before?.neededMinutes === null) fact.checked = false;
    const short = (between: typeof after) => between !== null && between.neededMinutes !== null && between.neededMinutes > between.freeMinutes;
    if (short(after) || short(before)) fact.tooShort = true;
  }
  return facts;
}

/** How a planned visit fits the travel of one employee: whether it does, and the minutes from the visit before. */
export interface TravelFit {
  fits: boolean;
  /** Minutes from the visit before on the same day, null for the first visit of the day or when not known. */
  beforeMinutes: number | null;
}

/** The last index whose value is at most `at` in an ascending list, or -1. */
function lastAtMost(values: readonly number[], at: number): number {
  let low = 0;
  let high = values.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= at) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** Wider than any day, so the visits of the same day as a start in the period are all read. */
const NEIGHBOUR_MARGIN_MS = 2 * 24 * 60 * MINUTE_MS;

/**
 * Travel of a visit at one place, for many starts and employees, as `travelProblem` judges each: from the visit before
 * on the same day to the place, and from there to the visit after. For free times, which ask this for every start
 * (#707). The visit is at the address, or else at the location. Cost: two queries and geocoderSetUp, for the whole period.
 */
export async function travelAt(
  tx: Transaction,
  scope: TravelScope,
  input: { addressId: string | null; locationId: string; employeeIds: readonly string[]; from: Date; to: Date; exceptId: string | null },
): Promise<(employeeId: string, startsAt: Date, endsAt: Date) => TravelFit> {
  const rule = await ruleOf(scope);
  const self = await stopOf(tx, { kind: input.addressId ? "on_site" : "on_premises", addressId: input.addressId, locationId: input.locationId, startsAt: input.from, endsAt: input.from });
  const rows = input.employeeIds.length === 0 ? [] : await tx.$queryRaw<(StopRow & { employee_id: string })[]>`
    select a.employee_id, ap.id, ap.starts_at, ap.ends_at, ap.kind, ap.address_id, ap.location_id,
      case when ap.kind = 'on_site' then ca.geo[0] when ap.kind = 'on_premises' then l.geo[0] end as longitude,
      case when ap.kind = 'on_site' then ca.geo[1] when ap.kind = 'on_premises' then l.geo[1] end as latitude, l.time_zone
    from appointment_assignment a join appointment ap on ap.id = a.appointment_id join location l on l.id = ap.location_id
    left join customer_address ca on ca.id = ap.address_id
    where a.employee_id = any(${[...input.employeeIds]}::uuid[]) and a.is_blocking and ap.id is distinct from ${input.exceptId}::uuid
      and ap.ends_at > ${new Date(input.from.getTime() - NEIGHBOUR_MARGIN_MS)} and ap.starts_at < ${new Date(input.to.getTime() + NEIGHBOUR_MARGIN_MS)}
      and not (ap.status = 'held' and ap.hold_expires_at <= ${rule.now})`;
  // By employee: the visits by their end, for the one before, and by their start, for the one after.
  const byEmployee = new Map<string, { byEnd: Stop[]; ends: number[]; byStart: Stop[]; starts: number[] }>();
  // One pass groups the rows by employee, so a big team costs no more than its visits.
  const grouped = new Map<string, Stop[]>(input.employeeIds.map((employeeId) => [employeeId, []]));
  for (const row of rows) grouped.get(row.employee_id)?.push(stopOfRow(row));
  for (const [employeeId, stops] of grouped) {
    const byEnd = [...stops].sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime());
    const byStart = [...stops].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    byEmployee.set(employeeId, { byEnd, ends: byEnd.map((stop) => stop.endsAt.getTime()), byStart, starts: byStart.map((stop) => -stop.startsAt.getTime()).reverse() });
  }
  return (employeeId, startsAt, endsAt) => {
    const theirs = byEmployee.get(employeeId);
    if (!theirs) return { fits: true, beforeMinutes: null };
    const planned: Stop = { ...self, startsAt, endsAt };
    const previous = theirs.byEnd[lastAtMost(theirs.ends, startsAt.getTime())];
    // `starts` holds the starts negated and reversed, ascending: the first start at or after the end is the last
    // negated start at most minus the end.
    const at = lastAtMost(theirs.starts, -endsAt.getTime());
    const next = at === -1 ? undefined : theirs.byStart[theirs.byStart.length - 1 - at];
    const before = previous ? gap(previous, planned, rule.unknownMinutes) : null;
    const after = next ? gap(planned, next, rule.unknownMinutes) : null;
    const short = (between: typeof before) => between !== null && between.neededMinutes !== null && between.neededMinutes > between.freeMinutes;
    return { fits: !short(before) && !short(after), beforeMinutes: before?.neededMinutes ?? null };
  };
}
