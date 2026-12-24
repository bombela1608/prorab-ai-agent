import type { Transaction } from "@/platform/db";
import { eventBus } from "@/platform/events";
import { newId } from "@/platform/ids";

// A saved address asks the worker for its position (PILOT-B6). The worker looks it up after the save, so saving never
// waits for the service of positions and works when it is switched off. src/modules/schedule/positions.ts handles it.

/** The event of an address that is new or changed. It carries the row, never the address. */
export const ADDRESS_SAVED = "address.saved";

/** The rows that hold an address with a position: `customer_address.address` and `location.address`. */
export type AddressRow = "customer_address" | "location";

/** The same address, whatever the order of its keys and an empty line2. */
export function sameAddress(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown) =>
    value && typeof value === "object"
      ? JSON.stringify(
          Object.entries(value)
            .filter(([, part]) => part !== null && part !== undefined && part !== "")
            .sort(([x], [y]) => x.localeCompare(y)),
        )
      : JSON.stringify(value ?? null);
  return canonical(a) === canonical(b);
}

/**
 * Forgets the position of a changed address and asks the worker for the new one. Call it in the transaction of the save,
 * after the row is written, for a new row and for one whose address changed. Cost: one update and one event.
 */
export async function addressSaved(scope: { tx: Transaction; tenantId: string; now: Date }, row: { type: AddressRow; id: string }): Promise<void> {
  const { tx, tenantId, now } = scope;
  if (row.type === "customer_address") await tx.$executeRaw`update customer_address set geo = null where id = ${row.id}::uuid`;
  else await tx.$executeRaw`update location set geo = null where id = ${row.id}::uuid`;
  await eventBus().publish(tx, { id: newId(), type: ADDRESS_SAVED, tenantId, occurredAt: now, entity: row, data: {} });
}
