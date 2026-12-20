import type { Prisma } from "@/generated/prisma/client";
import type { ScopeFilter } from "@/platform/permissions";

// The range of quote.read, on its own so that the leads list can filter by quotes without a cycle of imports (#542).

const NO_ONE = "00000000-0000-0000-0000-000000000000";

/** Quotes in the range of a filter. */
export function quotesInRange(filter: ScopeFilter): Prisma.QuoteWhereInput {
  return {
    AND: [
      filter.scope === "OWN" ? { createdByType: "member", createdById: filter.membershipId ?? NO_ONE } : {},
      filter.locationIds !== null ? { locationId: { in: [...filter.locationIds] } } : {},
    ],
  };
}
