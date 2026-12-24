import type { GraphQLFieldResolver } from "graphql";
import { AREA_NAME_MAX, POSTAL_CODE_MAX, POSTAL_CODES_MAX, postalCodeOf } from "@/modules/schedule/postal-codes";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockRecord, Store } from "./store";

// The mock of the service areas of PILOT-B6.5, for the postal codes on /settings/locations (PILOT-F8.3, #454). It keeps
// the rules of saveServiceArea: codes are cleaned and given once, a code is listed by one location only
// (`postal_code_taken` with the codes), areas of one location may share codes, names are unique in a location, the travel
// fee stays zero, an old version is refused. Areas of archived locations do not count. A member limited to locations
// reads and changes the areas of those locations only.
// Not kept: the order of two saves at the same time, which the server makes wait for each other.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface ServiceAreaDeps {
  storeOf: (tenantId: string) => Store;
  /** The locations the member is limited to, or null for all. */
  locationIdsOf: (context: GraphQLContext) => readonly string[] | null;
  currencyOf: (tenantId: string) => string;
}

const error = (code: string, reason: string | null, message: string, field: string[] | null, details: Record<string, unknown> | null = null) => ({
  __typename: "UserError",
  code,
  reason,
  message,
  field,
  details,
});

/** The example area of alpha: North serves three postal codes of downtown Los Angeles; South lists none. */
export function serviceAreaRecords(north: MockRecord, currency: string): Record<string, MockRecord[]> {
  const at = "2026-12-01T17:00:00.000Z";
  return {
    ServiceArea: [
      {
        __typename: "ServiceArea",
        id: "01960000-0000-7000-8000-0000000f0a01",
        createdAt: at,
        updatedAt: at,
        version: 1,
        name: String(north.name),
        locationId: north.id,
        postalCodes: ["90012", "90013", "90014"],
        travelFee: { __typename: "Money", amount: "0", currency },
      },
    ],
  };
}

export function serviceAreaResolvers(deps: ServiceAreaDeps) {
  const inRange = (context: GraphQLContext, locationId: string) => {
    const ids = deps.locationIdsOf(context);
    return ids === null || ids.includes(locationId);
  };

  const view = (store: Store, area: MockRecord) => ({ ...area, location: store.get("Location", String(area.locationId)) });

  const sortKey = (store: Store, area: MockRecord) => String(store.get("Location", String(area.locationId))?.name ?? "");

  const payload = (store: Store, area: MockRecord | null, errors: unknown[] = []) => ({ serviceArea: area && view(store, area), errors });

  const Query: Record<string, Resolver> = {
    serviceAreas: (_parent, _args, context) => {
      const session = allowed(context, "catalog.read");
      const store = deps.storeOf(session.tenantId);
      return store
        .all("ServiceArea")
        .filter((area) => inRange(context, String(area.locationId)))
        .sort((a, b) => sortKey(store, a).localeCompare(sortKey(store, b)) || String(a.name).localeCompare(String(b.name)) || a.id.localeCompare(b.id))
        .map((area) => view(store, area));
    },
  };

  const Mutation: Record<string, Resolver> = {
    serviceAreaSave: (_parent, args, context) => {
      const session = allowed(context, "catalog.manage");
      const store = deps.storeOf(session.tenantId);
      const name = String(args.name ?? "").trim();
      if (!name) return payload(store, null, [error("VALIDATION", "required", "Enter the name.", ["name"])]);
      if (name.length > AREA_NAME_MAX) return payload(store, null, [error("VALIDATION", "too_long", "The name is too long.", ["name"])]);
      const fee = args.travelFee as { amount: unknown } | null | undefined;
      if (fee && BigInt(String(fee.amount)) !== BigInt(0)) {
        return payload(store, null, [error("VALIDATION", "not_supported", "Travel fees are not charged yet. Leave the fee at zero.", ["travelFee"])]);
      }
      const codes = [...new Set((args.postalCodes as string[]).map(postalCodeOf))];
      if (codes.some((code) => code === "")) return payload(store, null, [error("VALIDATION", "required", "A postal code is empty.", ["postalCodes"])]);
      if (codes.some((code) => code.length > POSTAL_CODE_MAX)) return payload(store, null, [error("VALIDATION", "too_long", "A postal code is too long.", ["postalCodes"])]);
      if (codes.length > POSTAL_CODES_MAX) {
        return payload(store, null, [error("VALIDATION", "too_many", `An area can list at most ${POSTAL_CODES_MAX} postal codes.`, ["postalCodes"])]);
      }

      const location = store.get("Location", String(args.locationId));
      if (!location || location.archivedAt || !inRange(context, location.id)) {
        return payload(store, null, [error("VALIDATION", "invalid", "The location does not exist.", ["locationId"])]);
      }
      const current = args.id ? store.get("ServiceArea", String(args.id)) : null;
      if (args.id && (!current || !inRange(context, String(current.locationId)))) {
        return payload(store, null, [error("NOT_FOUND", null, "No service area has this id.", ["id"])]);
      }
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return payload(store, current, [error("CONFLICT", "version_old", "The service area was changed in the meantime.", null)]);
      }
      const others = store.all("ServiceArea").filter((area) => area.id !== current?.id);
      if (others.some((area) => area.locationId === location.id && String(area.name).toLowerCase() === name.toLowerCase())) {
        return payload(store, current, [error("VALIDATION", "taken", "Another area of this location has this name.", ["name"])]);
      }
      const listed = new Set(
        others
          .filter((area) => area.locationId !== location.id && !store.get("Location", String(area.locationId))?.archivedAt)
          .flatMap((area) => area.postalCodes as string[]),
      );
      const taken = codes.filter((code) => listed.has(code)).sort();
      if (taken.length > 0) {
        return payload(store, current, [error("VALIDATION", "postal_code_taken", "Another location lists these postal codes.", ["postalCodes"], { postalCodes: taken })]);
      }

      const now = new Date().toISOString();
      const fields = { name, locationId: location.id, postalCodes: codes, updatedAt: now };
      if (current) {
        Object.assign(current, fields, { version: Number(current.version) + 1 });
        return payload(store, current);
      }
      const area = store.put({
        __typename: "ServiceArea",
        id: newId(),
        createdAt: now,
        version: 1,
        travelFee: { __typename: "Money", amount: "0", currency: deps.currencyOf(session.tenantId) },
        ...fields,
      });
      return payload(store, area);
    },
  };

  return { Query, Mutation };
}
