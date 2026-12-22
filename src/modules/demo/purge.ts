import { deleteCompanyRows } from "@/modules/company/purge";
import { config } from "@/platform/config";
import { createDatabase, type Database } from "@/platform/db";
import { fileStore } from "@/platform/files";
import { asPurge, asSystem } from "@/platform/tenancy";
import { DEMO_OLD_PREFIX } from "./copies";

// Deleting the old copies of the demo company (PILOT-B11.4). Each copy goes as a company of company:purge does, in the
// same order, and then its acceptance of the terms and its row: nothing of an old copy stays. The purge login may
// delete only rows of a company that is in `purging` or is an old copy (migration demo_old_copies), so the current
// copy at `demo` is out of its reach.

export interface DemoPurgeReport {
  /** The addresses of the deleted copies. */
  copies: string[];
  /** Deleted rows of all copies. */
  rows: number;
  files: number;
}

/** Thrown when the purge login does not see a listed copy as an old copy. A defect: nothing of it is deleted. */
export class NotOldCopyError extends Error {
  constructor(tenantId: string) {
    super(`The company ${tenantId} is not an old copy of the demo company for the purge login.`);
    this.name = "NotOldCopyError";
  }
}

/**
 * Deletes every old copy of the demo company: files, one-time links, sessions, the rows of every company table with
 * the purge login, then its acceptance of the terms and its row in tenant. A run that stops in the middle is finished
 * by the next run. `purgeDatabase` and `database` are for tests: the purge login and the login of the application.
 * Cost per copy: one transaction per company table, one list and one delete per 1,000 files.
 */
export async function purgeOldDemoCopies(options: { purgeDatabase?: Database; database?: Database } = {}): Promise<DemoPurgeReport> {
  const url = config().PURGE_DATABASE_URL;
  if (!options.purgeDatabase && !url) throw new Error("PURGE_DATABASE_URL is not set. Only the release task has the login of the purge.");
  const database = options.purgeDatabase ?? createDatabase(url!);
  const report: DemoPurgeReport = { copies: [], rows: 0, files: 0 };
  try {
    const copies = await asSystem(
      (tx) => tx.tenant.findMany({ where: { isDemo: true, slug: { startsWith: DEMO_OLD_PREFIX } }, select: { id: true, slug: true }, orderBy: { slug: "asc" } }),
      { database: options.database },
    );
    for (const copy of copies) {
      // The purge login checks the copy with its own rule, before anything of the copy is deleted.
      const visible = await asPurge(copy.id, database, (tx) => tx.$queryRaw<{ id: string }[]>`select app_purging_tenant_id() as id`);
      if (visible[0]?.id !== copy.id) throw new NotOldCopyError(copy.id);

      // Keys of files start with the id of the company, as for company:purge.
      report.files += await fileStore().deleteFolder(copy.id);
      await asSystem(async (tx) => {
        await tx.authToken.deleteMany({ where: { tenantId: copy.id } });
        await tx.userSession.deleteMany({ where: { tenantId: copy.id } });
      }, { database: options.database });
      const rows = await deleteCompanyRows(copy.id, database, { keepHistory: false });
      report.rows += Object.values(rows).reduce((sum, count) => sum + count, 0);
      report.rows += await asPurge(copy.id, database, async (tx) => {
        const terms = await tx.$executeRaw`delete from terms_acceptance where tenant_id = ${copy.id}::uuid`;
        const company = await tx.$executeRaw`delete from tenant where id = ${copy.id}::uuid`;
        return terms + company;
      });
      report.copies.push(copy.slug);
    }
    return report;
  } finally {
    if (!options.purgeDatabase) await database.$disconnect();
  }
}
