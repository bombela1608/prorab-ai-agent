import { createHash } from "node:crypto";
import { addressSaved } from "@/modules/company/address-saved";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { errorFields, log } from "@/platform/log";
import { asSystem, withTenant } from "@/platform/tenancy";
import { IMPORT_STARTED } from "./commands";
import { readImport, type CheckedRow } from "./reading";
import { importReport, type ReportReason } from "./report";
import type { ImportedCustomer } from "./rows";

// The import of customers in the worker (PILOT-B9), in the job group `import`. Each row is one transaction; the job
// counts the rows that are done, so a worker that stops in the middle, or a second one that takes the same event,
// continues after the last saved row and imports no row twice.

const REPORT_TYPE = "text/csv";

/**
 * A job whose counters have not moved for this long is closed by the cleaning. A run lasts at most the 15 minutes of
 * the group `import` and saves a row every few milliseconds, so after an hour no run is coming: the event failed for
 * good, for example because the file is gone. Without closing, the job would keep `import_job_running_key` and no new
 * import of the company could start.
 */
export const IMPORT_STUCK_MS = 60 * 60_000;

/**
 * Imports the rows of a job: reads the file in a process without database credentials, then saves each row in its own
 * transaction, and at the end writes the report. A repeated event finds the job finished and does nothing.
 * Cost: one read of the file, one reading process, per row one transaction with a lock of the job, one read of the
 * contacts and up to five inserts; at the end one write to the file store and one transaction.
 */
export interface ImportOptions {
  /** Stops after this many rows of this run without finishing, as a worker that stops in the middle. Tests only. */
  stopAfterRows?: number;
}

export async function processImport(event: DomainEvent, options: ImportOptions = {}): Promise<void> {
  const { tenantId } = event;
  const jobId = event.entity.id;
  const found = await withTenant(tenantId, async (tx) => {
    const job = await tx.importJob.findUnique({ where: { id: jobId }, include: { file: true } });
    const company = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { country: true } });
    return job ? { job, country: company.country } : null;
  });
  if (!found || found.job.finishedAt) return;
  const { job, country } = found;
  // The command took only a checked file; the check is repeated here, as the worker reads it.
  if (job.file.scanState !== "clean") {
    await closeWith(tenantId, jobId, "file_refused", job.file.name);
    return;
  }
  const read = await readImport(await fileStore().read(job.file.storageKey), job.mapping, country);
  const author = typeof event.data.membershipId === "string" ? event.data.membershipId : null;

  if ("problem" in read) {
    await closeWith(tenantId, jobId, read.problem, job.file.name);
    return;
  }
  // The count of rows is set once; a repeated run finds it set.
  await withTenant(tenantId, (tx) => tx.importJob.updateMany({ where: { id: jobId, processed: 0, total: 0 }, data: { total: read.rows.length } }));
  for (let done = 0; ; done += 1) {
    let more: boolean;
    try {
      more = await importNextRow(tenantId, jobId, read.rows, author);
    } catch (error) {
      // A row that cannot be saved is refused as `failed`, and the import goes on with the next row; repeating the
      // event would fail on the same row again and keep the company's imports locked.
      log.error("Import row failed", { tenantId, jobId, ...errorFields(error) });
      more = await refuseNextRow(tenantId, jobId, read.rows);
    }
    if (!more) break;
    if (options.stopAfterRows !== undefined && done + 1 >= options.stopAfterRows) return;
  }
  await finish(tenantId, jobId, job.file.name, read.header, read.rows, read.phoneColumn ?? undefined);
}

/**
 * Saves the next row of the job, the one after `processed`, and counts it. The job row is locked, so two runs of the
 * same job never save the same row. Returns false when every row is done.
 */
async function importNextRow(tenantId: string, jobId: string, rows: readonly CheckedRow[], author: string | null): Promise<boolean> {
  return withTenant(tenantId, async (tx) => {
    const [job] = await tx.$queryRaw<{ processed: number }[]>`select processed from import_job where id = ${jobId}::uuid and finished_at is null for update`;
    if (!job || job.processed >= rows.length) return false;
    const row = rows[job.processed];
    const now = new Date();
    let counted: "imported" | "known" | "rejected";
    if (!row.result.ok) {
      await tx.importJobRow.create({ data: { id: newId(), tenantId, jobId, line: row.line, reason: row.result.reason } });
      counted = "rejected";
    } else if (await isKnown(tx, row.result.customer)) {
      // A known phone or email changes nothing, also when an earlier row of the same file brought it.
      await tx.importJobRow.create({ data: { id: newId(), tenantId, jobId, line: row.line, reason: "known" } });
      counted = "known";
    } else {
      await createCustomer(tx, tenantId, row.result.customer, author, now);
      counted = "imported";
    }
    await tx.importJob.update({ where: { id: jobId }, data: { processed: { increment: 1 }, [counted]: { increment: 1 }, updatedAt: now } });
    return true;
  });
}

/** Counts the next row as refused with `failed`, after its own transaction was rolled back. Returns false when every row is done. */
async function refuseNextRow(tenantId: string, jobId: string, rows: readonly CheckedRow[]): Promise<boolean> {
  return withTenant(tenantId, async (tx) => {
    const [job] = await tx.$queryRaw<{ processed: number }[]>`select processed from import_job where id = ${jobId}::uuid and finished_at is null for update`;
    if (!job || job.processed >= rows.length) return false;
    const line = rows[job.processed].line;
    await tx.importJobRow.upsert({ where: { tenantId_jobId_line: { tenantId, jobId, line } }, create: { id: newId(), tenantId, jobId, line, reason: "failed" }, update: {} });
    await tx.importJob.update({ where: { id: jobId }, data: { processed: { increment: 1 }, rejected: { increment: 1 }, updatedAt: new Date() } });
    return true;
  });
}

/** Ends a job with one reason for the whole file, on line 0, and a report without cells. */
async function closeWith(tenantId: string, jobId: string, reason: "file_refused" | "too_many" | "failed", fileName: string) {
  await withTenant(tenantId, (tx) =>
    tx.importJobRow.upsert({ where: { tenantId_jobId_line: { tenantId, jobId, line: 0 } }, create: { id: newId(), tenantId, jobId, line: 0, reason }, update: {} }),
  );
  await finish(tenantId, jobId, fileName, [], [], undefined);
}

/**
 * Closes the jobs that have not moved for IMPORT_STUCK_MS, with `failed` on line 0, so the company can start a new
 * import. The rows saved before stay, and the report lists the refused rows without their cells.
 * Cost: one transaction per company, and per closed job one write to the file store and two transactions.
 */
export async function closeStuckImports(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  // Tests that move the clock forward limit the round to their own company, so imports of other tests stay.
  const companies = await asSystem((tx) => tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true }, orderBy: { id: "asc" } }));
  const before = new Date(now.getTime() - IMPORT_STUCK_MS);
  let closed = 0;
  for (const company of companies) {
    const stuck = await withTenant(company.id, (tx) =>
      tx.importJob.findMany({ where: { finishedAt: null, updatedAt: { lt: before } }, select: { id: true, file: { select: { name: true } } } }),
    );
    for (const job of stuck) {
      log.warn("Import closed as stuck", { tenantId: company.id, jobId: job.id });
      await closeWith(company.id, job.id, "failed", job.file.name);
      closed += 1;
    }
  }
  return closed;
}

/** Does a customer that is neither archived nor merged have this phone or email? */
async function isKnown(tx: Transaction, customer: ImportedCustomer): Promise<boolean> {
  const contacts = [...(customer.phone ? [{ kind: "phone", valueNormalized: customer.phone }] : []), ...(customer.email ? [{ kind: "email", valueNormalized: customer.email }] : [])];
  const known = await tx.customerContact.findFirst({ where: { OR: contacts, customer: { archivedAt: null, mergedIntoId: null } }, select: { id: true } });
  return known !== null;
}

/**
 * The customer of a row with its contacts, address and notes. No message goes to them: the only event asks for the
 * position of the address, and without a consent no SMS is sent (PILOT-B9, Decided).
 */
async function createCustomer(tx: Transaction, tenantId: string, customer: ImportedCustomer, author: string | null, now: Date) {
  const customerId = newId();
  const stamps = { createdAt: now, updatedAt: now };
  await tx.customer.create({ data: { id: customerId, tenantId, kind: customer.kind.toLowerCase(), displayName: customer.displayName, locale: customer.language, ...stamps } });
  const contacts = [...(customer.phone ? [{ kind: "phone", value: customer.phone }] : []), ...(customer.email ? [{ kind: "email", value: customer.email }] : [])];
  await tx.customerContact.createMany({
    data: contacts.map((contact) => ({ id: newId(), tenantId, customerId, kind: contact.kind, value: contact.value, valueNormalized: contact.value, isPrimary: true, ...stamps })),
  });
  if (customer.address) {
    const addressId = newId();
    await tx.customerAddress.create({ data: { id: addressId, tenantId, customerId, address: customer.address, accessNotes: customer.accessNote, ...stamps } });
    // Its position is looked up by the worker, as for an address saved by hand. The event reaches no customer.
    await addressSaved({ tx, tenantId, now }, { type: "customer_address", id: addressId });
  }
  // The note of the row, and an access note that has no address to stay with, are notes of the customer.
  const notes = [customer.note, customer.address ? null : customer.accessNote].filter((body): body is string => Boolean(body));
  if (author && notes.length > 0) {
    await tx.note.createMany({ data: notes.map((body) => ({ id: newId(), tenantId, subjectType: "customer", subjectId: customerId, authorMembershipId: author, body, ...stamps })) });
  }
}

/**
 * Writes the report and marks the job finished. The key of the report is fixed per job, so a second run writes the same
 * file and only one row names it.
 */
async function finish(tenantId: string, jobId: string, fileName: string, header: readonly string[], rows: readonly CheckedRow[], phoneColumn: number | undefined) {
  const listed = await withTenant(tenantId, (tx) => tx.importJobRow.findMany({ where: { jobId }, select: { line: true, reason: true } }));
  const cellsOf = new Map(rows.map((row) => [row.line, row.cells]));
  const content = importReport(
    header,
    listed.map((row) => ({ line: row.line, reason: row.reason as ReportReason, cells: cellsOf.get(row.line) ?? [] })),
    phoneColumn,
  );
  const storageKey = `${tenantId}/imports/${jobId}/report.csv`;
  await fileStore().write({ key: storageKey, content, contentType: REPORT_TYPE });
  await withTenant(tenantId, async (tx) => {
    const [job] = await tx.$queryRaw<{ finished_at: Date | null }[]>`select finished_at from import_job where id = ${jobId}::uuid for update`;
    if (!job || job.finished_at) return;
    const now = new Date();
    const reportId = newId();
    await tx.fileObject.create({
      data: {
        id: reportId,
        tenantId,
        storageKey,
        name: `${fileName.replace(/\.csv$/i, "")}-report.csv`,
        mimeType: REPORT_TYPE,
        sizeBytes: BigInt(content.length),
        checksum: createHash("sha256").update(content).digest("hex"),
        // The server made it, so it is checked.
        scanState: "clean",
        uploadedByType: "system",
        createdAt: now,
        updatedAt: now,
      },
    });
    await tx.importJob.update({ where: { id: jobId }, data: { reportFileId: reportId, finishedAt: now, updatedAt: now, version: { increment: 1 } } });
  });
}

export function registerImportHandlers(bus: EventBus): void {
  bus.on(IMPORT_STARTED, (event) => processImport(event), { group: "import" });
}
