import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import { asSystem, withTenant } from "@/platform/tenancy";

// Deletes what nobody needs any more. The worker runs it once an hour. See MVP-B5 in docs/milestones/mvp/backend.md.

/** Expired rows stay this long after their end, for questions from support. */
export const EXPIRED_KEPT_MS = 7 * 24 * 60 * 60_000;

/** Handled events and finished timers stay this long. Failed events stay until they are repeated or deleted by us. */
export const HANDLED_KEPT_MS = 30 * 24 * 60 * 60_000;

/**
 * Company tables with an end time. Each story that adds such a table adds it here.
 * The names come from these lists only, never from a request.
 */
export const EXPIRING_TABLES: readonly { table: string; endColumn: string }[] = [{ table: "idempotency_record", endColumn: "expires_at" }];

/** Global tables with an end time, cleaned by app_system: links, sessions and windows of rate limits (MVP-B3). */
export const EXPIRING_GLOBAL_TABLES: readonly { table: string; endColumn: string }[] = [
  { table: "auth_token", endColumn: "expires_at" },
  { table: "user_session", endColumn: "expires_at" },
  { table: "rate_limit", endColumn: "window_start" },
];

export interface CleaningResult {
  expired: number;
  events: number;
  timers: number;
  /** Companies whose cleaning failed this time; the next run tries them again. */
  failedCompanies: number;
}

/**
 * Runs inside withTenant for each company, one after another, because app_system may not read company tables.
 * outbox_event and timer are the exceptions: app_system cleans them for all companies at once.
 * Cost: one statement per expiring table and company, two for events and timers.
 */
export async function clean(now: Date): Promise<CleaningResult> {
  const expiredBefore = new Date(now.getTime() - EXPIRED_KEPT_MS);
  const handledBefore = new Date(now.getTime() - HANDLED_KEPT_MS);
  const companies = await asSystem((tx) => tx.tenant.findMany({ select: { id: true }, orderBy: { id: "asc" } }));
  let expired = 0;
  let failedCompanies = 0;
  for (const company of companies) {
    // One company that fails, as with a lock or a timeout, must not stop the others and the shared tables.
    try {
      expired += await withTenant(company.id, async (tx) => {
        let count = 0;
        for (const { table, endColumn } of EXPIRING_TABLES) {
          count += await tx.$executeRawUnsafe(`delete from "${table}" where "${endColumn}" < $1`, expiredBefore);
        }
        return count;
      });
    } catch (error) {
      failedCompanies += 1;
      log.warn("Cleaning of a company failed, tried again next time", { tenantId: company.id, ...errorFields(error) });
      errorReporter().report(error, { tenantId: company.id });
    }
  }
  expired += await asSystem(async (tx) => {
    let count = 0;
    for (const { table, endColumn } of EXPIRING_GLOBAL_TABLES) {
      count += await tx.$executeRawUnsafe(`delete from "${table}" where "${endColumn}" < $1`, expiredBefore);
    }
    return count;
  });
  const [events, timers] = await asSystem(async (tx) => [
    await tx.$executeRaw`delete from outbox_event where published_at < ${handledBefore}`,
    await tx.$executeRaw`delete from timer where done_at < ${handledBefore}`,
  ]);
  return { expired, events, timers, failedCompanies };
}
