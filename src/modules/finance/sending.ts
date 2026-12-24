import { createHash } from "node:crypto";
import type { Transaction } from "@/platform/db";
import { emailSenderFor } from "@/platform/email";
import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { platformUrl } from "@/platform/hosts";
import { log } from "@/platform/log";
import { SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { lineTotals } from "@/modules/catalog/pricing";
import { documentBranding } from "@/modules/branding/documents";
import { readContact, type CompanyContact } from "@/modules/company/contact";
import { CUSTOMER_MESSAGES_SETTING, RECEIPT_EMAIL_SETTING, switchOn } from "@/modules/company/settings";
import { formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { CREDIT_NOTE_ISSUED, locationOfInvoice } from "./billing";
import type { CommandScope } from "@/platform/commands";
import { nextNumber } from "@/platform/commands/numbers";
import { addressLines, renderCreditNotePdf, renderInvoicePdf, renderReceiptPdf, type InvoiceDocument } from "./pdf";
import { COUNTING_PAYMENT_STATUSES, RECEIPT_NUMBERS } from "./rules";
import { handleProviderMessage, PROVIDER_MESSAGE_RECEIVED } from "./provider-messages";
import { REFUND_REQUESTED, sendRefund } from "./refunds";

// The worker makes the PDF of an issued invoice once and sends it to the customer (MVP-B8). invoiceSend sends the same
// PDF again. A failed send sets sendFailedAt and throws, so the event bus tries again; the email follows once the
// service is back. The PDF of a credit note is made the same way, once (PILOT-B5); it is not emailed. Every received
// payment gets a receipt R-n with its PDF, sent once to the main email of the customer when there is one (PILOT-B5).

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
/** The answer of the read of an invoice email when this event already sent it. */
const ALREADY_SENT = "already_sent";

/**
 * Sends the PDF of an issued invoice. A repeated event sends nothing when the last email of the invoice went to the same
 * address after the event. The invoice keeps only its last email, so a repeat of an older request to another address,
 * after a newer one was sent, sends again; so does a worker that stops between the email and the record. It goes to
 * `data.recipient` when it is sent again, otherwise to the main email of the customer.
 */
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
    // The bus delivers an event at least once: an email to the same address after the event means it went out (#571).
    if (to && invoice.sentTo === to && invoice.sentAt && invoice.sentAt > event.occurredAt) return ALREADY_SENT;
    const contact = await readContact(tx);
    return to && { to, invoice, company: tenant.legalName, address: addressLines(location.address as Address | null).join("\n"), contact, timeZone: location.timeZone };
  });
  // A company that is closing or deleted sends nothing to its customers, and no PDF is made: the invoice stays issued and
  // unsent. The status is read in the transaction that reads the email, so it costs no query of its own (#325).
  if (email === NOT_SERVING || email === ALREADY_SENT) return;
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

/**
 * Does the company email receipts to its customers? Only when it switched receipts on (RECEIPT_EMAIL_SETTING) and
 * messages to customers are on (CUSTOMER_MESSAGES_SETTING, PILOT-B8): with that switch off no receipt is emailed,
 * though the receipt and its PDF are still made (review of #667). Invoice emails (sendInvoice) do not read it.
 * Cost: two reads by key.
 */
async function receiptsEmailed(tx: Transaction): Promise<boolean> {
  return (await switchOn(tx, CUSTOMER_MESSAGES_SETTING)) && (await switchOn(tx, RECEIPT_EMAIL_SETTING));
}

/** The events of a payment that has come: recorded by a person, or taken by card. Each gets a receipt. */
export const PAYMENT_RECEIVED_EVENTS = ["payment.recorded_offline", "payment.captured"];

/**
 * Gives a received payment its receipt: the row with the next number R-n, then its PDF, then the email to the main
 * address of the customer when the company has switched on emailed receipts. Each step is done once, so a repeated event sends nothing twice; a failed email throws, so
 * the event bus tries again. A company that is closing makes no receipt.
 * Cost: a lock of the payment row and one number; then four reads, one render, one write to the file store and one
 * email, each the first time only.
 */
export async function sendReceipt(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const paymentId = event.entity.id;
  const now = new Date();
  const made = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true, slug: true, status: true } });
    if (tenant.status !== SERVING_STATUS) return null;
    await tx.$executeRaw`select 1 from payment where id = ${paymentId}::uuid for no key update`;
    // A payment taken back before the worker came to it gets no receipt, and none is sent (review of #656).
    const { status } = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { status: true } });
    if (!COUNTING_PAYMENT_STATUSES.includes(status)) return null;
    let receipt = await tx.receipt.findFirst({ where: { paymentId }, include: { file: true } });
    if (!receipt) {
      const scope: CommandScope = { tx, tenantId, actor: { type: "system", id: null }, requestId: event.id, now, can: () => true };
      receipt = await tx.receipt.create({
        data: { id: newId(), tenantId, paymentId, number: await nextNumber(scope, RECEIPT_NUMBERS), createdAt: now, updatedAt: now },
        include: { file: true },
      });
    }
    if (receipt.file && receipt.sentAt) return null;
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: {
        customer: { include: { addresses: { where: { archivedAt: null }, orderBy: { createdAt: "asc" }, take: 1 } } },
        order: { include: { address: true } },
        allocations: { where: { reversedAt: null }, include: { invoice: { select: { number: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    });
    const location = await locationOfInvoice(tx, payment.orderId);
    const contact = await readContact(tx);
    return {
      receipt,
      payment,
      to: receipt.sentAt || !(await receiptsEmailed(tx)) ? null : await mainEmail(tx, payment.customerId),
      company: tenant.legalName,
      address: location.address as Address,
      contact,
      brand: receipt.file ? null : await documentBranding(tx, tenantId),
      messageId: `<receipt-${receipt.id}@${tenant.slug}.${platformUrl().host}>`,
    };
  });
  if (!made) return;
  const { receipt, payment } = made;
  let file = receipt.file;
  let content: Uint8Array;
  if (file) content = await fileStore().read(file.storageKey);
  else {
    content = await renderReceiptPdf({
      company: { brand: made.brand!, address: made.address, ...made.contact },
      number: receipt.number,
      receivedOn: payment.receivedOn.toISOString().slice(0, 10),
      method: payment.method,
      currency: payment.currency,
      customer: { name: payment.customer.displayName, address: (payment.order?.address?.address ?? payment.customer.addresses[0]?.address ?? null) as Address },
      invoices: [...new Set(payment.allocations.map((allocation) => allocation.invoice.number).filter((number): number is string => Boolean(number)))],
      amount: payment.amount,
    });
    const storageKey = `${tenantId}/receipts/${receipt.id}.pdf`;
    await fileStore().write({ key: storageKey, content, contentType: PDF_TYPE });
    file = await withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`select 1 from receipt where id = ${receipt.id}::uuid for update`;
      const current = await tx.receipt.findUniqueOrThrow({ where: { id: receipt.id }, include: { file: true } });
      if (current.file) return current.file;
      const row = await pdfFileRow(tx, { tenantId, storageKey, name: `${receipt.number}.pdf`, content, now });
      await tx.receipt.update({ where: { id: receipt.id }, data: { fileId: row.id, updatedAt: now, version: { increment: 1 } } });
      return row;
    });
  }
  // Without an email of the customer, or with emailed receipts off, the receipt is kept, and nothing is sent.
  if (!made.to) return;
  const amount = formatMoney(payment.amount, payment.currency);
  const values = {
    name: payment.customer.displayName,
    number: receipt.number,
    amount,
    company: made.company,
    receivedOn: formatCalendarDate(payment.receivedOn.toISOString().slice(0, 10)),
    address: addressLines(made.address).join("\n"),
    questions: questionsLine(made.contact, made.company),
  };
  // A payment has one of these events, and the bus gives an event to one worker at a time, so a receipt is not sent by
  // two at once. A repeated event finds sentAt and sends nothing. A worker that stopped after sending and before saving
  // sentAt sends it again with the same Message-ID, which mail programs show once (review of #656, as PILOT-B8 does).
  await (await emailSenderFor(tenantId)).send({
    to: made.to,
    messageId: made.messageId,
    subject: t("emails.receipt.subject", values),
    text: t("emails.receipt.body", values),
    attachments: [{ fileName: file.name, contentType: PDF_TYPE, content }],
  });
  await withTenant(tenantId, (tx) => tx.receipt.update({ where: { id: receipt.id }, data: { sentTo: made.to, sentAt: new Date(), updatedAt: now, version: { increment: 1 } } }));
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerFinanceHandlers(bus: EventBus): void {
  bus.on("invoice.issued", sendInvoice);
  bus.on(INVOICE_SEND_REQUESTED, sendInvoice);
  bus.on(REFUND_REQUESTED, sendRefund);
  bus.on(PROVIDER_MESSAGE_RECEIVED, handleProviderMessage);
  bus.on(CREDIT_NOTE_ISSUED, makeCreditNotePdf);
  for (const type of PAYMENT_RECEIVED_EVENTS) bus.on(type, sendReceipt);
}
