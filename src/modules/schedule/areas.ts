import { z } from "zod";
import type { Transaction } from "@/platform/db";
import { defineCommand, ok, refused, refusedWith } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { AREA_NAME_MAX, POSTAL_CODE_MAX, POSTAL_CODES_MAX } from "./rules";

// Service areas of PILOT-B6.5: the postal codes a location serves. An online booking goes to the location that lists the
// postal code of the customer; outside of all lists there is no online booking. The office books anywhere.

type Tx = Transaction;

const id = z.uuid();
const version = z.number().int().nullish();

const invalid = (field: string[], message: string, reason = "invalid", details?: Record<string, unknown>): UserError => ({
  code: "VALIDATION",
  reason,
  message,
  field,
  ...(details ? { details } : {}),
});

/** A postal code as it is stored and compared: no space at the ends, one space inside at most, capital letters. */
export function postalCodeOf(text: string): string {
  return text.trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * The codes that a postal code of a customer matches in a list: itself, and for a US ZIP+4 such as 98101-1234 also the
 * five digits before the dash.
 */
function lookupCodes(postalCode: string): string[] {
  const code = postalCodeOf(postalCode);
  const zip = /^(\d{5})-\d{4}$/.exec(code);
  return zip ? [code, zip[1]] : [code];
}

/**
 * Creates or changes a service area. Postal codes are cleaned and given once. A code can be listed by one location
 * only; areas of one location may share codes. Saves of one company wait for each other, so two locations cannot take
 * the same code at the same time. Travel fees are not charged in the pilot: any fee but zero returns VALIDATION.
 */
export const saveServiceArea = defineCommand({
  name: "service_area.save",
  permission: "catalog.manage",
  input: z.object({
    id: id.nullish(),
    name: z.string(),
    locationId: id,
    postalCodes: z.array(z.string()),
    travelFee: z.object({ amount: z.bigint(), currency: z.string() }).nullish(),
    version,
  }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const name = input.name.trim();
    if (!name) return refused(invalid(["name"], "Enter the name.", "required"));
    if (name.length > AREA_NAME_MAX) return refused(invalid(["name"], "The name is too long.", "too_long"));
    if (input.travelFee && input.travelFee.amount !== BigInt(0)) {
      return refused(invalid(["travelFee"], "Travel fees are not charged yet. Leave the fee at zero.", "not_supported"));
    }
    const codes = [...new Set(input.postalCodes.map(postalCodeOf))];
    if (codes.some((code) => code === "")) return refused(invalid(["postalCodes"], "A postal code is empty.", "required"));
    if (codes.some((code) => code.length > POSTAL_CODE_MAX)) return refused(invalid(["postalCodes"], "A postal code is too long.", "too_long"));
    if (codes.length > POSTAL_CODES_MAX) return refused(invalid(["postalCodes"], `An area can list at most ${POSTAL_CODES_MAX} postal codes.`, "too_many"));

    const locations = scopeFilter(scope, "catalog.manage").locationIds;
    const location = await tx.location.findUnique({ where: { id: input.locationId } });
    if (!location || location.archivedAt || (locations !== null && !locations.includes(location.id))) {
      return refused(invalid(["locationId"], "The location does not exist."));
    }
    // One save of areas at a time in a company, until the end of the transaction. The lock comes before the area is
    // read, so of two saves with the same version the second sees the first and answers version_old.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext('service_area'), hashtext(${tenantId}))`;
    const current = input.id ? await tx.serviceArea.findUnique({ where: { id: input.id } }) : null;
    if (input.id && !current) return refused({ code: "NOT_FOUND", message: "No service area has this id.", field: ["id"] });
    if (current && locations !== null && !locations.includes(current.locationId)) {
      return refused({ code: "NOT_FOUND", message: "No service area has this id.", field: ["id"] });
    }
    if (current && input.version != null && input.version !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The service area was changed in the meantime." });
    }
    const refuse = (error: UserError) => (current ? refusedWith({ id: current.id }, error) : refused(error));

    const sameName = await tx.serviceArea.count({
      where: { locationId: location.id, name: { equals: name, mode: "insensitive" }, ...(current ? { id: { not: current.id } } : {}) },
    });
    if (sameName > 0) return refuse(invalid(["name"], "Another area of this location has this name.", "taken"));
    const taken = codes.length === 0 ? [] : await codesOfOtherLocations(tx, location.id, codes);
    if (taken.length > 0) {
      return refuse(invalid(["postalCodes"], "Another location lists these postal codes.", "postal_code_taken", { postalCodes: taken }));
    }

    const fields = { name, locationId: location.id, postalCodes: codes, updatedAt: now };
    if (!current) {
      const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
      const created = await tx.serviceArea.create({ data: { id: newId(), tenantId, currency, createdAt: now, ...fields } });
      return ok({ id: created.id });
    }
    await tx.serviceArea.update({ where: { id: current.id }, data: { ...fields, version: { increment: 1 } } });
    return ok({ id: current.id });
  },
});

/** The codes of the list that areas of other locations, not archived, list already, in order. */
async function codesOfOtherLocations(tx: Tx, locationId: string, codes: string[]): Promise<string[]> {
  const rows = await tx.serviceArea.findMany({
    where: { locationId: { not: locationId }, location: { archivedAt: null }, postalCodes: { hasSome: codes } },
    select: { postalCodes: true },
  });
  const listed = new Set(rows.flatMap((row) => row.postalCodes));
  return codes.filter((code) => listed.has(code)).sort();
}

/** `serviceAreas`: the areas of the locations in the reader's range, by location name, then area name. */
export async function readServiceAreas(context: RequestContext) {
  const locations = scopeFilter(context, "catalog.read").locationIds;
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.serviceArea.findMany({
      where: locations === null ? {} : { locationId: { in: [...locations] } },
      include: { location: true },
      orderBy: [{ location: { name: "asc" } }, { name: "asc" }, { id: "asc" }],
    });
    return rows.map(areaView);
  });
}

export async function readServiceArea(context: RequestContext, areaId: string) {
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.serviceArea.findUnique({ where: { id: areaId }, include: { location: true } });
    return row ? areaView(row) : null;
  });
}

function areaView<T extends { travelFee: bigint; currency: string }>(row: T) {
  return { ...row, travelFee: { amount: row.travelFee, currency: row.currency } };
}

/** Where an online booking goes: the location, and why; or `outside` when no location serves the postal code. */
export type OnlineLocation = { locationId: string; by: "area" | "oldest" } | { locationId: null; by: "outside" };

/**
 * The location of an online booking (portal, chat, widget) for a postal code (PILOT-B6.5).
 * - No location of the company lists a postal code: the oldest location that is not archived.
 * - Otherwise the location that lists the code; if two do (a location was archived and opened again), the older one.
 * - Otherwise, also without a postal code, `outside`: no online booking. The chat hands over, the portal shows the phone.
 * Areas of archived locations do not count. Cost: one read of the areas, and one of the oldest location if none lists.
 */
export async function onlineLocation(tx: Tx, postalCode: string | null | undefined): Promise<OnlineLocation> {
  const areas = await tx.serviceArea.findMany({
    where: { location: { archivedAt: null }, NOT: { postalCodes: { isEmpty: true } } },
    select: { postalCodes: true, location: { select: { id: true, createdAt: true } } },
  });
  if (areas.length === 0) {
    const oldest = await tx.location.findFirst({ where: { archivedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
    return oldest ? { locationId: oldest.id, by: "oldest" } : { locationId: null, by: "outside" };
  }
  const wanted = postalCode ? lookupCodes(postalCode) : [];
  const serving = areas
    .filter((area) => area.postalCodes.some((code) => wanted.includes(code)))
    .map((area) => area.location)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return serving.length > 0 ? { locationId: serving[0].id, by: "area" } : { locationId: null, by: "outside" };
}
