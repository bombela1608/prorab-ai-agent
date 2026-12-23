import type { Transaction } from "@/platform/db";
import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import { RATE_LIMIT_KEPT_MS } from "@/platform/rate-limit";
import { asSystem, withTenant } from "@/platform/tenancy";

// Deletes what nobody needs any more. The worker runs it once an hour. See MVP-B5 in docs/milestones/mvp/backend.md.

/** Expired rows stay this long after their end, for questions from support. */
export const EXPIRED_KEPT_MS = 7 * 24 * 60 * 60_000;

/** Handled events and finished timers stay this long. Failed events stay until they are repeated or deleted by us. */
export const HANDLED_KEPT_MS = 30 * 24 * 60 * 60_000;

/**
 * Rows deleted in one transaction. A transaction may last 30 seconds; after an outage a table can hold far more old rows
 * than one statement deletes in that time, so each batch commits on its own and every run makes progress.
 */
export const CLEANING_BATCH = 10_000;

/**
 * Company tables with an end time. Each story that adds such a table adds it here.
 * The names come from these lists only, never from a request.
 */
export const EXPIRING_TABLES: readonly { table: string; endColumn: string; keptMs: number }[] = [
  { table: "idempotency_record", endColumn: "expires_at", keptMs: EXPIRED_KEPT_MS },
  // Messages of providers stay 30 days after the worker handled them, for questions of support (PILOT-B5). Unhandled ones stay.
  { table: "inbound_event", endColumn: "processed_at", keptMs: HANDLED_KEPT_MS },
];

/** Global tables with an end time, cleaned by app_system: links, sessions and windows of rate limits (MVP-B3). */
export const EXPIRING_GLOBAL_TABLES: readonly { table: string; endColumn: string; keptMs: number }[] = [
  { table: "auth_token", endColumn: "expires_at", keptMs: EXPIRED_KEPT_MS },
  { table: "user_session", endColumn: "expires_at", keptMs: EXPIRED_KEPT_MS },
  // A window of a rate limit ends minutes after it starts; its rows are of no use after that.
  { table: "rate_limit", endColumn: "window_start", keptMs: RATE_LIMIT_KEPT_MS },
];

export interface CleaningResult {
  expired: number;
  events: number;
  timers: number;
  /** Companies whose cleaning failed this time; the next run tries them again. */
  failedCompanies: number;
}

/**
 * Deletes the rows of one condition in batches, each run by `inTransaction`, until a batch is not full. The condition
 * reads the end time as $1; with `tenantIds` it also reads them as $3.
 */
async function deleteInBatches(
  inTransaction: (run: (tx: Transaction) => Promise<number>) => Promise<number>,
  table: string,
  condition: string,
  value: Date,
  batch: number,
  tenantIds?: readonly string[] | null,
): Promise<number> {
  let total = 0;
  const values = tenantIds === undefined ? [value, batch] : [value, batch, tenantIds];
  for (;;) {
    const deleted = await inTransaction((tx) =>
      tx.$executeRawUnsafe(`delete from "${table}" where ctid in (select ctid from "${table}" where ${condition} limit $2)`, ...values),
    );
    total += deleted;
    if (deleted < batch) return total;
  }
}

/**
 * Runs inside withTenant for each company, one after another, because app_system may not read company tables.
 * outbox_event and timer are the exceptions: app_system cleans them for all companies at once.
 * Cost: per expiring table and company, and for each shared table, one statement per CLEANING_BATCH rows, each in its
 * own transaction.
 */
export async function clean(now: Date, batch: number = CLEANING_BATCH, only: { tenantIds?: readonly string[] } = {}): Promise<CleaningResult> {
  const handledBefore = new Date(now.getTime() - HANDLED_KEPT_MS);
  // Tests limit the cleaning of company rows to their own companies: the files that run beside them, such as the check
  // that a demo session changes no row, keep theirs.
  const tenantIds = only.tenantIds ?? null;
  const companies = tenantIds
    ? tenantIds.map((id) => ({ id }))
    : await asSystem((tx) => tx.tenant.findMany({ select: { id: true }, orderBy: { id: "asc" } }));
  let expired = 0;
  let failedCompanies = 0;
  for (const company of companies) {
    // One company that fails, as with a lock or a timeout, must not stop the others and the shared tables.
    try {
      for (const { table, endColumn, keptMs } of EXPIRING_TABLES) {
        expired += await deleteInBatches((run) => withTenant(company.id, run), table, `"${endColumn}" < $1`, new Date(now.getTime() - keptMs), batch);
      }
    } catch (error) {
      failedCompanies += 1;
      log.warn("Cleaning of a company failed, tried again next time", { tenantId: company.id, ...errorFields(error) });
      errorReporter().report(error, { tenantId: company.id });
    }
  }
  for (const { table, endColumn, keptMs } of EXPIRING_GLOBAL_TABLES) {
    expired += await deleteInBatches(asSystem, table, `"${endColumn}" < $1`, new Date(now.getTime() - keptMs), batch);
  }
  const ofCompanies = "($3::uuid[] is null or tenant_id = any($3::uuid[]))";
  const events = await deleteInBatches(asSystem, "outbox_event", `published_at < $1 and ${ofCompanies}`, handledBefore, batch, tenantIds);
  const timers = await deleteInBatches(asSystem, "timer", `done_at < $1 and ${ofCompanies}`, handledBefore, batch, tenantIds);
  return { expired, events, timers, failedCompanies };
}
