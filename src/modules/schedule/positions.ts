import { ADDRESS_SAVED, type AddressRow } from "@/modules/company/address-saved";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { geocoderFor, type GeoAddress, type Geocoder, type Position } from "@/platform/geocoder";
import { withTenant } from "@/platform/tenancy";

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
 * know keeps no position. Throws GeocoderUnavailableError when the service fails, so the event is tried again. The
 * lookup runs outside a transaction. Cost: one read, one request to the service and one update.
 */
export async function locateSavedAddress(event: DomainEvent, geocoderOf: (tenantId: string) => Promise<Geocoder> = geocoderFor): Promise<void> {
  const row = { type: event.entity.type as AddressRow, id: event.entity.id };
  if (row.type !== "customer_address" && row.type !== "location") return;
  const saved = await withTenant(event.tenantId, (tx) => readSaved(tx, row));
  if (!saved || saved.located || !isAddress(saved.address)) return;
  const position = await (await geocoderOf(event.tenantId)).locate(saved.address);
  if (!position) return;
  await withTenant(event.tenantId, (tx) => writePosition(tx, row, saved.address, position));
}

/** Called once by the worker, through registerScheduleHandlers. */
export function registerPositionHandlers(bus: EventBus): void {
  bus.on(ADDRESS_SAVED, (event) => locateSavedAddress(event));
}
