import { withTenant } from "@/platform/tenancy";

// Whether a company is a copy of the demo company (PILOT-B11). Such a company uses the fakes of the adapters that reach
// people or paid services, so nothing of the demo reaches a customer or a provider.

/** The address of the current copy of the demo company. Other demo companies are copies in build or old copies. */
export const DEMO_SLUG = "demo";

/** The answers so far, per company that exists. `is_demo` is set when a company is made and never changes. */
const known = new Map<string, boolean>();

/**
 * True for a copy of the demo company. Works inside and outside a transaction of the same company. A company whose row
 * this process cannot see yet, such as a copy whose build has not committed it, counts as a copy and is not kept: so it
 * uses the fakes until its row is seen, and never a paid service by mistake.
 * Cost: one read of the company by its key, once per company and process.
 */
export async function isDemoCompany(tenantId: string): Promise<boolean> {
  const cached = known.get(tenantId);
  if (cached !== undefined) return cached;
  const row = await withTenant(tenantId, (tx) => tx.tenant.findUnique({ where: { id: tenantId }, select: { isDemo: true } }));
  if (!row) return true;
  known.set(tenantId, row.isDemo);
  return row.isDemo;
}
