import { ADDRESS_SAVED, type AddressRow } from "@/modules/company/address-saved";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { geocoderFor, type GeoAddress, type Geocoder, type Position } from "@/platform/geocoder";
import { withTenant } from "@/platform/tenancy";
import { settlePeriods, visitsBefore, type TravelScope } from "./travel";

// The position of a saved address (PILOT-B6). The save publishes address.saved; the worker asks the Geocoder here, after
// the save. When the service fails, the handler throws and the event bus tries again later (RETRY_DELAYS_MS). Until
// then the address has no position, and travel to it counts as unknown.

interface Saved {
  address: unknown;
  located: boolean;
}

async function readSaved(tx: Transaction, row: { type: AddressRow; id: string }): Promise<Saved | undefined> {
  const found =
    row.type === "customer_address"
      ? await tx.$queryRaw<Saved[]>`select address, geo is not null as located from customer_address where id = ${row.id}::uuid and archived_at is null`
      : await tx.$queryRaw<Saved[]>`select address, geo is not null as located from location where id = ${row.id}::uuid and archived_at is null`;
  return found[0];
}

/**
 * Writes the position as point(longitude, latitude), only while the row still holds the address that was looked up and
 * has no position: a change made during the lookup has its own event, and wins.
 */
async function writePosition(tx: Transaction, row: { type: AddressRow; id: string }, address: unknown, position: Position): Promise<void> {
  const json = JSON.stringify(address);
  if (row.type === "customer_address") {
    await tx.$executeRaw`update customer_address set geo = point(${position.longitude}, ${position.latitude}) where id = ${row.id}::uuid and address = ${json}::jsonb and geo is null`;
  } else {
    await tx.$executeRaw`update location set geo = point(${position.longitude}, ${position.latitude}) where id = ${row.id}::uuid and address = ${json}::jsonb and geo is null`;
  }
}

const isAddress = (value: unknown): value is GeoAddress =>
  !!value && typeof value === "object" && typeof (value as GeoAddress).line1 === "string" && typeof (value as GeoAddress).city === "string" && typeof (value as GeoAddress).country === "string";

/**
 * Looks up the position of the address of the event and saves it. An archived row, a row without an address, and one
 * that has its position already need nothing, so a second delivery costs one read. An address that the service does not
 * know keeps no position. Either way the travel of the visits there is calculated again. Throws GeocoderUnavailableError
 * when the service fails, so the event is tried again. The lookup runs outside a transaction. Cost: one read, one
 * request to the service, one update and settleVisitsAt.
 */
export async function locateSavedAddress(event: DomainEvent, geocoderOf: (tenantId: string) => Promise<Geocoder> = geocoderFor): Promise<void> {
  const row = { type: event.entity.type as AddressRow, id: event.entity.id };
  if (row.type !== "customer_address" && row.type !== "location") return;
  const saved = await withTenant(event.tenantId, (tx) => readSaved(tx, row));
  if (!saved || saved.located || !isAddress(saved.address)) return;
  const position = await (await geocoderOf(event.tenantId)).locate(saved.address);
  // The worker has no request: its clock is the time of this delivery.
  const scope = { tenantId: event.tenantId, now: new Date() };
  await withTenant(event.tenantId, async (tx) => {
    if (position) await writePosition(tx, row, saved.address, position);
    await settleVisitsAt(tx, scope, row);
  });
}

/**
 * Calculates the travel of the open visits at a place again, and of the visits before them, once its position is known
 * or known to be missing. No visit moves: where travel no longer fits, the period ends when the next visit starts and
 * the calendar marks both with `travel_time` (PILOT-B6). The employees are locked as bookings lock them. Cost: one
 * query and one lock, then three queries per visit.
 */
async function settleVisitsAt(tx: Transaction, scope: TravelScope, row: { type: AddressRow; id: string }): Promise<void> {
  const visits = await tx.appointment.findMany({
    where: {
      ...(row.type === "customer_address" ? { addressId: row.id, kind: "on_site" } : { locationId: row.id, kind: "on_premises" }),
      endsAt: { gt: scope.now },
      assignments: { some: { isBlocking: true } },
    },
    select: { id: true, startsAt: true, endsAt: true, assignments: { where: { isBlocking: true }, select: { employeeId: true } } },
  });
  if (visits.length === 0) return;
  const employees = [...new Set(visits.flatMap((visit) => visit.assignments.map((assignment) => assignment.employeeId)))].sort();
  await tx.$queryRaw`select id from employee where id = any(${employees}::uuid[]) order by id for update`;
  const before = await Promise.all(visits.map((visit) => visitsBefore(tx, scope.now, visit.assignments.map((assignment) => assignment.employeeId), visit, visit.id)));
  await settlePeriods(tx, scope, [...visits.map((visit) => visit.id), ...before.flat()]);
}

/** Called once by the worker, through registerScheduleHandlers. */
export function registerPositionHandlers(bus: EventBus): void {
  bus.on(ADDRESS_SAVED, (event) => locateSavedAddress(event));
}
