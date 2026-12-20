import { createHash } from "node:crypto";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { IMPORT_STARTED } from "./commands";
import { readImport, type CheckedRow } from "./reading";
import { importReport, type ReportReason } from "./report";
import type { ImportedCustomer } from "./rows";

// The import of customers in the worker (PILOT-B9), in the job group `import`. Each row is one transaction; the job
// counts the rows that are done, so a worker that stops in the middle, or a second one that takes the same event,
// continues after the last saved row and imports no row twice.

const REPORT_TYPE = "text/csv";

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
  const read = await readImport(await fileStore().read(job.file.storageKey), job.mapping, country);
  const author = typeof event.data.membershipId === "string" ? event.data.membershipId : null;

  if ("problem" in read) {
    await withTenant(tenantId, (tx) =>
      tx.importJobRow.upsert({
        where: { tenantId_jobId_line: { tenantId, jobId, line: 0 } },
        create: { id: newId(), tenantId, jobId, line: 0, reason: read.problem },
        update: {},
      }),
    );
    await finish(tenantId, jobId, job.file.name, [], [], undefined);
    return;
  }
  // The count of rows is set once; a repeated run finds it set.
  await withTenant(tenantId, (tx) => tx.importJob.updateMany({ where: { id: jobId, processed: 0, total: 0 }, data: { total: read.rows.length } }));
  for (let done = 0; await importNextRow(tenantId, jobId, read.rows, author); done += 1) {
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

/** Does a customer that is neither archived nor merged have this phone or email? */
async function isKnown(tx: Transaction, customer: ImportedCustomer): Promise<boolean> {
  const contacts = [...(customer.phone ? [{ kind: "phone", valueNormalized: customer.phone }] : []), ...(customer.email ? [{ kind: "email", valueNormalized: customer.email }] : [])];
  const known = await tx.customerContact.findFirst({ where: { OR: contacts, customer: { archivedAt: null, mergedIntoId: null } }, select: { id: true } });
  return known !== null;
}

/**
 * The customer of a row with its contacts, address and notes. No message goes to them: no event is published, and
 * without a consent no SMS is sent (PILOT-B9, Decided).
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
    await tx.customerAddress.create({ data: { id: newId(), tenantId, customerId, address: customer.address, accessNotes: customer.accessNote, ...stamps } });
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
