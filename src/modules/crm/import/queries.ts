import { fileOf } from "@/modules/files";
import type { RequestContext } from "@/platform/context";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";

// The read of an import for docs/api/graphql/staff/02-pilot.graphql (PILOT-B9).

/** One import with its counts and, once it is finished, its report; or null. Cost: one query. */
export async function importJobById(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const job = await tx.importJob.findUnique({ where: { id }, include: { reportFile: true } });
    if (!job) return null;
    return {
      id: job.id,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      version: job.version,
      kind: job.kind,
      total: job.total,
      processed: job.processed,
      imported: job.imported,
      known: job.known,
      rejected: job.rejected,
      reportFile: job.reportFile ? fileOf(job.reportFile, context) : null,
      finishedAt: job.finishedAt,
    };
  });
}
