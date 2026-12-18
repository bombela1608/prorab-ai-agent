import { fileStore } from "@/platform/files";
import { asSystem, withTenant } from "@/platform/tenancy";

// Deletes files that nobody keeps: uploads that were not attached within 24 hours, and files taken off their last
// record. The worker runs it with the hourly cleaning (MVP-B8).

/** Files deleted in one company at a time, so a long list does not keep one transaction open. */
const BATCH = 100;

/**
 * Deletes the content of each file whose time is over, then marks its row deleted. The row stays, so history that
 * names the file still finds its name. Cost: per company one read, one delete in the file store and one update per file.
 */
export async function deleteUnkeptFiles(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  // Tests that move the clock forward limit the round to their own company, so uploads of other tests stay.
  const companies = await asSystem((tx) => tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true }, orderBy: { id: "asc" } }));
  let deleted = 0;
  for (const company of companies) {
    deleted += await withTenant(company.id, async (tx) => {
      const files = await tx.fileObject.findMany({ where: { deletedAt: null, retentionUntil: { lt: now } }, select: { id: true, storageKey: true }, take: BATCH });
      for (const file of files) {
        await fileStore().delete(file.storageKey);
        await tx.fileObject.update({ where: { id: file.id }, data: { deletedAt: now, updatedAt: now } });
      }
      return files.length;
    });
  }
  return deleted;
}
