import { asSystem, withTenant } from "@/platform/tenancy";
import { DAY_MS } from "@/platform/time/units";

// Old notices are deleted in the hourly cleaning of MVP-B5, as "Decided" in PILOT-B10 says.

/** A notice, on the page or by email, is kept this long after it was made. */
export const NOTIFICATION_KEPT_DAYS = 90;

/**
 * Deletes the notices older than NOTIFICATION_KEPT_DAYS in every company. `only` limits it to one company, for tests.
 * Cost per company: one delete.
 */
export async function deleteOldNotifications(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  const before = new Date(now.getTime() - NOTIFICATION_KEPT_DAYS * DAY_MS);
  const companies = await asSystem((tx) => tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true }, orderBy: { id: "asc" } }));
  let deleted = 0;
  for (const company of companies) {
    deleted += await withTenant(company.id, async (tx) => (await tx.notification.deleteMany({ where: { createdAt: { lt: before } } })).count);
  }
  return deleted;
}
