import { withTenant } from "@/platform/tenancy";
import { SETTINGS } from "./settings";

/** Largest page of a list. See docs/api/README.md#graphql-conventions. */
export const MAX_PAGE = 100;

/** The company of the request. */
export async function readTenant(tenantId: string) {
  return withTenant(tenantId, (tx) => tx.tenant.findUniqueOrThrow({ where: { id: tenantId } }));
}

/** Every setting of the catalog, with the stored value or its default. */
export async function readSettings(tenantId: string) {
  const stored = await withTenant(tenantId, (tx) => tx.tenantSetting.findMany());
  const byKey = new Map(stored.map((s) => [s.key, s.value]));
  return Object.entries(SETTINGS).map(([key, setting]) => ({ key, value: byKey.has(key) ? byKey.get(key) : setting.default }));
}

/** One page of locations, newest first. The cursor is the id of the last location of the page before. */
export async function readLocations(tenantId: string, page: { first: number; after?: string | null }) {
  const first = Math.min(Math.max(page.first, 0), MAX_PAGE);
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.location.findMany({
      where: page.after ? { id: { lt: page.after } } : undefined,
      orderBy: { id: "desc" },
      take: first + 1,
    });
    const nodes = rows.slice(0, first);
    return {
      nodes,
      pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null },
      totalCount: await tx.location.count(),
    };
  });
}
