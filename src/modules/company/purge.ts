import { createDatabase, type Database, type Transaction } from "@/platform/db";
import { config } from "@/platform/config";
import { fileStore } from "@/platform/files";
import { asPurge, asSystem } from "@/platform/tenancy";
import { DAY_MS } from "@/platform/time/units";

// Deleting a company on request (MVP-I5), after its 30 days in `closing`: every row of its tables, its files and its
// one-time links. The row of the company and the history of its closing stay, as docs/state-machines.md#tenant says.
// V1-B6 adds the other stores of v1.0 and deletion in groups.

/** Days between the request to delete a company and its deletion, in which support can still cancel it. */
export const CLOSING_WINDOW_DAYS = 30;

/** The first moment a company that started closing at `closingAt` may be deleted: the guard of `purge` and company:close use it. */
export function purgeFromOf(closingAt: Date): Date {
  return new Date(closingAt.getTime() + CLOSING_WINDOW_DAYS * DAY_MS);
}

/** The audit actions of the closing and the deletion. Their entries stay with the row of the company. */
export const CLOSING_ACTIONS = {
  closureRequested: "tenant.closure_requested",
  closureCancelled: "tenant.closure_cancelled",
  purgeStarted: "tenant.purge_started",
  purgeCompleted: "tenant.purge_completed",
} as const;

/**
 * Rows that stay in a purged table: the history of the company itself, which names no person. The column and its
 * values come from this map only, never from a request. app_purge may read exactly these columns (migration
 * company_deletion); purge.test.ts checks that both name the same.
 */
export const KEPT: Record<string, { column: string; values: string[] }> = {
  state_transition: { column: "entity_type", values: ["tenant"] },
  audit_log: { column: "action", values: Object.values(CLOSING_ACTIONS) },
};

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/**
 * The company tables by name. A company table has `tenant_id not null`; the list comes from the catalog, so a new table
 * needs no change here. The one query of the code for it (#114); the RLS test reads the catalog on its own on purpose.
 */
export async function companyTables(tx: Transaction): Promise<string[]> {
  const rows = await tx.$queryRaw<{ name: string }[]>`
    select c.table_name as name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and c.is_nullable = 'NO' and t.table_type = 'BASE TABLE'
    order by c.table_name`;
  return rows.map((row) => row.name);
}

/** The company tables, children before the tables they reference, so each delete leaves no reference behind. */
export async function companyTablesInDeletionOrder(tx: Transaction): Promise<string[]> {
  const tables = await companyTables(tx);
  const references = await tx.$queryRaw<{ source: string; target: string }[]>`
    select distinct src.relname as source, tgt.relname as target from pg_constraint con
    join pg_class src on src.oid = con.conrelid join pg_class tgt on tgt.oid = con.confrelid
    join pg_namespace n on n.oid = src.relnamespace
    where con.contype = 'f' and n.nspname = 'public' and con.conrelid <> con.confrelid`;

  // A table can go once no remaining table references it.
  const order: string[] = [];
  let left = new Set(tables);
  while (left.size > 0) {
    const free = [...left].filter((table) => !references.some((ref) => ref.target === table && ref.source !== table && left.has(ref.source)));
    if (free.length === 0) throw new Error(`The company tables reference each other in a circle: ${[...left].join(", ")}.`);
    order.push(...free);
    left = new Set([...left].filter((table) => !free.includes(table)));
  }
  return order;
}

function keptCondition(table: string): { sql: string; values: string[] } {
  const kept = KEPT[table];
  return kept ? { sql: ` and ${quoted(kept.column)} <> all($2::text[])`, values: kept.values } : { sql: "", values: [] };
}

/** The rows of the company that a purge still has to delete, by table. Runs in a transaction of the company. */
export async function rowsLeftToPurge(tx: Transaction, tenantId: string): Promise<Record<string, number>> {
  const left: Record<string, number> = {};
  for (const table of await companyTablesInDeletionOrder(tx)) {
    const kept = keptCondition(table);
    const params: unknown[] = [tenantId, ...(kept.sql ? [kept.values] : [])];
    const [{ count }] = await tx.$queryRawUnsafe<{ count: bigint }[]>(`select count(*) as count from ${quoted(table)} where tenant_id = $1::uuid${kept.sql}`, ...params);
    if (count > BigInt(0)) left[table] = Number(count);
  }
  return left;
}

export interface PurgeReport {
  /** Deleted rows by table. */
  rows: Record<string, number>;
  files: number;
  links: number;
  /** Sessions in the company, with the device and address of its people. */
  sessions: number;
}

/** Thrown when the purge is started for a company that is not in `purging`. A defect of the caller. */
export class NotPurgingError extends Error {
  constructor(tenantId: string, status: string | null) {
    super(`The company ${tenantId} is ${status ?? "not visible to the purge"}, not purging.`);
    this.name = "NotPurgingError";
  }
}

/** Thrown when the purge is started for a company under a legal hold. Nothing is deleted. */
export class LegalHoldError extends Error {
  constructor(tenantId: string) {
    super(`The company ${tenantId} is under a legal hold; nothing is deleted.`);
    this.name = "LegalHoldError";
  }
}

/** The purge login cannot be used here: no address for it, or it cannot connect. */
export class PurgeLoginError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PurgeLoginError";
  }
}

/**
 * Throws PurgeLoginError unless the purge login connects. Support runs it before a company enters `purging`, which
 * cannot be undone, so no company waits there for a purge that cannot run. Cost: one connection and `select 1`.
 */
export async function checkPurgeLogin(): Promise<void> {
  const url = config().PURGE_DATABASE_URL;
  if (!url) throw new PurgeLoginError("PURGE_DATABASE_URL is not set. Only the release task has the purge login.");
  const database = createDatabase(url);
  try {
    await database.$queryRaw`select 1`;
  } catch (error) {
    throw new PurgeLoginError("The purge login cannot connect. The release after the one that added it makes the login.", { cause: error });
  } finally {
    await database.$disconnect();
  }
}

/**
 * Deletes the rows of every company table with the purge login, children first, each table in its own transaction.
 * With `keepHistory` the rows of KEPT stay, as for a company deleted on request; an old copy of the demo company keeps
 * nothing. Returns the deleted rows by table. Cost: one transaction per company table.
 */
export async function deleteCompanyRows(tenantId: string, purgeDatabase: Database, options: { keepHistory: boolean }): Promise<Record<string, number>> {
  const rows: Record<string, number> = {};
  const tables = await asPurge(tenantId, purgeDatabase, (tx) => companyTablesInDeletionOrder(tx));
  for (const table of tables) {
    // One statement per table, also for rows that reference rows of the same table: their keys are checked at the
    // end of the statement. purge.test.ts keeps out keys of RESTRICT, which would need two steps.
    const kept = options.keepHistory ? keptCondition(table) : { sql: "", values: [] };
    const params: unknown[] = [tenantId, ...(kept.sql ? [kept.values] : [])];
    const deleted = await asPurge(tenantId, purgeDatabase, (tx) => tx.$executeRawUnsafe(`delete from ${quoted(table)} where tenant_id = $1::uuid${kept.sql}`, ...params));
    if (deleted > 0) rows[table] = deleted;
  }
  return rows;
}

/**
 * Deletes the files, the one-time links and the rows of a company in `purging`. Each table is its own transaction, so a
 * stop in the middle leaves a company that a second run finishes. The rows are deleted with the purge login, which
 * row-level security lets delete only rows of a company in `purging`.
 * `purgeDatabase` and `database` are for tests: the purge login and the login of the application.
 * Cost: one transaction per company table, one list and one delete per 1,000 files.
 */
export async function purgeCompany(tenantId: string, options: { purgeDatabase?: Database; database?: Database } = {}): Promise<PurgeReport> {
  const url = config().PURGE_DATABASE_URL;
  if (!options.purgeDatabase && !url) throw new Error("PURGE_DATABASE_URL is not set. Only the release task has the login of the purge.");
  const database = options.purgeDatabase ?? createDatabase(url!);
  try {
    const status = await asPurge(tenantId, database, async (tx) => {
      const rows = await tx.$queryRaw<{ status: string }[]>`select status from tenant where id = ${tenantId}::uuid`;
      return rows[0]?.status ?? null;
    });
    if (status !== "purging") throw new NotPurgingError(tenantId, status);
    // A legal hold placed after the company entered purging, or before a run that is started again, stops it here too:
    // the guard of window_elapsed checked it only once. The purge login cannot read the column; the app login can.
    const held = await asSystem((tx) => tx.tenant.findUnique({ where: { id: tenantId }, select: { legalHold: true } }), { database: options.database });
    if (held?.legalHold) throw new LegalHoldError(tenantId);

    // Keys of files start with the id of the company (src/modules/files, src/modules/finance/sending.ts).
    const files = await fileStore().deleteFolder(tenantId);
    // Invitation links name the company, and sessions in it keep the device and address of its people. Both are global
    // rows, which app_system may delete.
    const links = await asSystem((tx) => tx.authToken.deleteMany({ where: { tenantId } }), { database: options.database });
    const sessions = await asSystem((tx) => tx.userSession.deleteMany({ where: { tenantId } }), { database: options.database });

    const rows = await deleteCompanyRows(tenantId, database, { keepHistory: true });
    return { rows, files, links: links.count, sessions: sessions.count };
  } finally {
    if (!options.purgeDatabase) await database.$disconnect();
  }
}
