import { fileStore } from "@/platform/files";
import { asSystem, withTenant } from "@/platform/tenancy";
import { checkedKeyOf, uploadKeyOf } from "./keys";

// Deletes files that nobody keeps: uploads that were not attached within 24 hours, and files taken off their last
// record. The worker runs it with the hourly cleaning (MVP-B8).

/** Files deleted in one company at a time, so a long list does not keep one transaction open. */
const BATCH = 100;

/**
 * Deletes the content of each file whose time is over, then marks its row deleted. The row stays, so history that
 * names the file still finds its name. Both keys of a file are deleted, whichever the row names: a check that was rolled
 * back leaves a copy, and the upload link can write the upload again after the check.
 * Cost: per company one read, and per file up to three deletes in the file store (two for an upload) and one update.
 */
export async function deleteUnkeptFiles(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  // Tests that move the clock forward limit the round to their own company, so uploads of other tests stay.
  const companies = await asSystem((tx) => tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true }, orderBy: { id: "asc" } }));
  let deleted = 0;
  for (const company of companies) {
    deleted += await withTenant(company.id, async (tx) => {
      const files = await tx.fileObject.findMany({ where: { deletedAt: null, retentionUntil: { lt: now } }, select: { id: true, storageKey: true }, take: BATCH });
      for (const file of files) {
        for (const key of new Set([file.storageKey, uploadKeyOf(company.id, file.id), checkedKeyOf(company.id, file.id)])) await fileStore().delete(key);
        await tx.fileObject.update({ where: { id: file.id }, data: { deletedAt: now, updatedAt: now } });
      }
      return files.length;
    });
  }
  return deleted;
}
