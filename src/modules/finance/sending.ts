import { createHash } from "node:crypto";
import type { Transaction } from "@/platform/db";
import { emailSenderFor } from "@/platform/email";
import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { lineTotals } from "@/modules/catalog/pricing";
import { documentBranding } from "@/modules/branding/documents";
import { readContact, type CompanyContact } from "@/modules/company/contact";
import { formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { CREDIT_NOTE_ISSUED, locationOfInvoice } from "./billing";
import { addressLines, renderCreditNotePdf, renderInvoicePdf, type InvoiceDocument } from "./pdf";
import { REFUND_REQUESTED, sendRefund } from "./refunds";

// The worker makes the PDF of an issued invoice once and sends it to the customer (MVP-B8). invoiceSend sends the same
// PDF again. A failed send sets sendFailedAt and throws, so the event bus tries again; the email follows once the
// service is back. The PDF of a credit note is made the same way, once (PILOT-B5); it is not emailed.

/** Asks the worker to send an issued invoice again, to `data.recipient`. */
export const INVOICE_SEND_REQUESTED = "invoice.send_requested";
const PDF_TYPE = "application/pdf";

type Address = InvoiceDocument["company"]["address"];

/** The main email of a customer: the one marked as main, otherwise the oldest one that did not bounce. */
export async function mainEmail(tx: Transaction, customerId: string): Promise<string | null> {
  const contact = await tx.customerContact.findFirst({
    where: { customerId, kind: "email", bouncedAt: null },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { value: true },
  });
  return contact?.value ?? null;
}

/** What the PDF shows. The address of the customer is the one of the order, otherwise their first one. */
async function documentOf(tx: Transaction, invoiceId: string) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    include: {
      lines: { orderBy: { position: "asc" } },
      customer: { include: { addresses: { where: { archivedAt: null }, orderBy: { createdAt: "asc" }, take: 1 } } },
      order: { include: { address: true } },
    },
  });
  // The look of the company now: an invoice issued from now on shows its logo and display name (#418).
  const brand = await documentBranding(tx, invoice.tenantId);
  const location = await locationOfInvoice(tx, invoice.orderId);
  const contact = await readContact(tx);
  const document: InvoiceDocument = {
    company: { brand, address: location.address as Address, ...contact },
    number: invoice.number!,
    job: invoice.order?.name ?? null,
    issuedAt: invoice.issuedAt!,
    dueAt: invoice.dueAt!,
    timeZone: location.timeZone,
    currency: invoice.currency,
    customer: { name: invoice.customer.displayName, address: (invoice.order?.address?.address ?? invoice.customer.addresses[0]?.address ?? null) as Address },
    lines: invoice.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity.toString(),
      unitPrice: line.unitPrice,
      discount: line.discount,
      total: line.total,
    })),
    status: invoice.status,
    subtotal: invoice.subtotal,
    taxTotal: invoice.taxTotal,
    ...lineTotalsOf(invoice.lines),
    total: invoice.total,
    balance: invoice.balance,
  };
  return { invoice, document };
}

/** The discounts and the tax of each rate of the stored lines of an invoice, for its PDF. */
function lineTotalsOf(lines: { total: bigint; discount: bigint; taxRate: { toString(): string } }[]) {
  const totals = lineTotals(lines.map((line) => ({ total: line.total, discount: line.discount, taxRate: line.taxRate.toString() })));
  return { discount: totals.discount, taxes: totals.taxes };
}

/**
 * The PDF of an invoice, made once. Later calls return the same file. The key is fixed per invoice, so a second worker
 * that makes it at the same time writes the same file, and only one row names it.
 * Cost: one render and one write to the file store the first time; reads afterwards.
 */
export async function invoicePdf(tenantId: string, invoiceId: string, now: Date) {
  const made = await withTenant(tenantId, async (tx) => {
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { pdfFile: true } });
    return invoice.pdfFile ? { file: invoice.pdfFile, content: await fileStore().read(invoice.pdfFile.storageKey) } : null;
  });
  if (made) return made;
  const { invoice, document } = await withTenant(tenantId, (tx) => documentOf(tx, invoiceId));
  const content = await renderInvoicePdf(document);
  const storageKey = `${tenantId}/invoices/${invoiceId}.pdf`;
  await fileStore().write({ key: storageKey, content, contentType: PDF_TYPE });
  const file = await withTenant(tenantId, async (tx) => {
    await tx.$executeRaw`select 1 from invoice where id = ${invoiceId}::uuid for update`;
    const current = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { pdfFile: true } });
    if (current.pdfFile) return current.pdfFile;
    const row = await pdfFileRow(tx, { tenantId, storageKey, name: `${invoice.number}.pdf`, content, now });
    await tx.invoice.update({ where: { id: invoiceId }, data: { pdfFileId: row.id } });
    return row;
  });
  return { file, content };
}

/** The row of a PDF that the server made. */
function pdfFileRow(tx: Transaction, file: { tenantId: string; storageKey: string; name: string; content: Uint8Array; now: Date }) {
  return tx.fileObject.create({
    data: {
      id: newId(),
      tenantId: file.tenantId,
      storageKey: file.storageKey,
      name: file.name,
      mimeType: PDF_TYPE,
      sizeBytes: BigInt(file.content.length),
      checksum: createHash("sha256").update(file.content).digest("hex"),
      // The server made it, so it is checked.
      scanState: "clean",
      uploadedByType: "system",
      createdAt: file.now,
      updatedAt: file.now,
    },
  });
}

/**
 * Makes the PDF of a credit note once, like the PDF of an invoice: the key is fixed per credit note, and only one row
 * names it. The company and the customer are those of its invoice. A company that is closing gets no PDF.
 * Cost: three reads, one render and one write to the file store; nothing when the PDF exists.
 */
export async function makeCreditNotePdf(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const creditNoteId = event.entity.id;
  const now = new Date();
  const note = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { status: true } });
    const row = await tx.creditNote.findUniqueOrThrow({ where: { id: creditNoteId } });
    if (tenant.status !== SERVING_STATUS || row.pdfFileId) return null;
    return { row, document: (await documentOf(tx, row.invoiceId)).document };
  });
  if (!note) return;
  const { row, document } = note;
  const content = await renderCreditNotePdf({
    company: document.company,
    number: row.number,
    invoiceNumber: document.number,
    issuedAt: row.createdAt,
    timeZone: document.timeZone,
    currency: row.currency,
    customer: document.customer,
    reason: row.reason,
    amount: row.amount,
    tax: row.taxTotal,
  });
  const storageKey = `${tenantId}/credit-notes/${creditNoteId}.pdf`;
  await fileStore().write({ key: storageKey, content, contentType: PDF_TYPE });
  await withTenant(tenantId, async (tx) => {
    await tx.$executeRaw`select 1 from credit_note where id = ${creditNoteId}::uuid for update`;
    const current = await tx.creditNote.findUniqueOrThrow({ where: { id: creditNoteId }, select: { pdfFileId: true } });
    if (current.pdfFileId) return;
    const file = await pdfFileRow(tx, { tenantId, storageKey, name: `${row.number}.pdf`, content, now });
    await tx.creditNote.update({ where: { id: creditNoteId }, data: { pdfFileId: file.id } });
  });
}

/** How the customer reaches the company: by its phone and email when it gave them (#243), otherwise by its address. */
export function questionsLine(contact: CompanyContact, company: string): string {
  const values = { ...contact, company };
  if (contact.phone && contact.email) return t("emails.invoice.questionsBoth", values);
  if (contact.phone) return t("emails.invoice.questionsPhone", values);
  if (contact.email) return t("emails.invoice.questionsEmail", values);
  return t("emails.invoice.questionsNone", values);
}

/** The answer of the read of an invoice email when the company does not serve its customers now. */
const NOT_SERVING = "not_serving";

/** Sends the PDF of an issued invoice: to `data.recipient` when it is sent again, otherwise to the main email of the customer. */
export async function sendInvoice(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const invoiceId = event.entity.id;
  const now = new Date();
  const email = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true, status: true } });
    if (tenant.status !== SERVING_STATUS) return NOT_SERVING;
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { customer: { select: { displayName: true } }, order: { select: { name: true } } } });
    const location = await locationOfInvoice(tx, invoice.orderId);
    const to = event.type === INVOICE_SEND_REQUESTED && typeof event.data.recipient === "string" ? event.data.recipient : await mainEmail(tx, invoice.customerId);
    const contact = await readContact(tx);
    return to && { to, invoice, company: tenant.legalName, address: addressLines(location.address as Address | null).join("\n"), contact, timeZone: location.timeZone };
  });
  // A company that is closing or deleted sends nothing to its customers, and no PDF is made: the invoice stays issued and
  // unsent. The status is read in the transaction that reads the email, so it costs no query of its own (#325).
  if (email === NOT_SERVING) return;
  const { file, content } = await invoicePdf(tenantId, invoiceId, now);
  // Without an email the invoice stays issued, and nothing is sent.
  if (!email) return;
  const { invoice } = email;
  const values = {
    name: invoice.customer.displayName,
    number: invoice.number ?? "",
    company: email.company,
    // The email ends with the name and address of the company, after its phone and email when it gave them (#243).
    address: email.address,
    questions: questionsLine(email.contact, email.company),
    balance: formatMoney(invoice.balance, invoice.currency),
    due: invoice.dueAt ? formatDate(invoice.dueAt.toISOString(), email.timeZone) : "",
    job: invoice.order?.name ?? "",
  };
  // With the name of the job of the order (MVP-B6), the customer sees which job the invoice is for.
  const texts = values.job ? ({ subject: "emails.invoice.subjectJob", body: "emails.invoice.bodyJob" } as const) : ({ subject: "emails.invoice.subject", body: "emails.invoice.body" } as const);
  try {
    await (await emailSenderFor(tenantId)).send({
      to: email.to,
      subject: t(texts.subject, values),
      text: t(texts.body, values),
      attachments: [{ fileName: file.name, contentType: PDF_TYPE, content }],
    });
  } catch (error) {
    await withTenant(tenantId, (tx) => tx.invoice.update({ where: { id: invoiceId }, data: { sendFailedAt: new Date() } }));
    log.warn("Invoice email failed, tried again later", { invoiceId, eventId: event.id });
    throw error;
  }
  await withTenant(tenantId, (tx) => tx.invoice.update({ where: { id: invoiceId }, data: { sentTo: email.to, sentAt: new Date(), sendFailedAt: null } }));
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerFinanceHandlers(bus: EventBus): void {
  bus.on("invoice.issued", sendInvoice);
  bus.on(INVOICE_SEND_REQUESTED, sendInvoice);
  bus.on(REFUND_REQUESTED, sendRefund);
  bus.on(CREDIT_NOTE_ISSUED, makeCreditNotePdf);
}
