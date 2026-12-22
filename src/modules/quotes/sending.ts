import { createHash } from "node:crypto";
import { documentBranding } from "@/modules/branding/documents";
import { lineTotals } from "@/modules/catalog/pricing";
import { readContact } from "@/modules/company/contact";
import { addressLines, type PdfAddress } from "@/modules/finance/pdf";
import { mainEmail, questionsLine } from "@/modules/finance/sending";
import type { Transaction } from "@/platform/db";
import { emailSenderFor } from "@/platform/email";
import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { linkFor } from "@/platform/links";
import { log } from "@/platform/log";
import { SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { renderQuotePdf, type QuoteDocument } from "./pdf";

// The worker makes the PDF of a sent quote once, stores its file and checksum on the quote, and sends it to the customer
// with the link (PILOT-B4, #418). Accepting sends the same PDF back with "You accepted quote". A revision is a new quote
// with its own PDF; the sent one keeps its file and checksum, so what a customer accepted stays provable (Done when 2).
// A failed email throws, so the event bus tries again.

const PDF_TYPE = "application/pdf";
/** The quote events that send the quote: submitted within the limits, or approved. Both end in `sent`. */
const SENT_EVENTS = ["quote.submitted", "quote.approved"] as const;
const ACCEPTED_EVENT = "quote.accepted";
/** The event of a company whose closing was cancelled: it serves its customers again. */
const CLOSURE_CANCELLED_EVENT = "tenant.closure_cancelled";
/** The answer of the read of a quote email when the company does not serve its customers now. */
const NOT_SERVING = "not_serving";

/** What the PDF shows. The address of the customer is the one of the quote, otherwise their first one. */
async function documentOf(tx: Transaction, tenantId: string, quoteId: string): Promise<{ number: string; revision: number; document: QuoteDocument }> {
  const quote = await tx.quote.findUniqueOrThrow({
    where: { id: quoteId },
    include: {
      lines: { orderBy: { position: "asc" } },
      location: true,
      address: true,
      customer: { include: { addresses: { where: { archivedAt: null }, orderBy: { createdAt: "asc" }, take: 1 } } },
    },
  });
  const totals = lineTotals(quote.lines.map((line) => ({ total: line.total, discount: line.discount, taxRate: line.taxRate.toString() })));
  const document: QuoteDocument = {
    company: { brand: await documentBranding(tx, tenantId), address: quote.location.address as PdfAddress | null, ...(await readContact(tx)) },
    number: quote.number,
    revision: quote.revision,
    sentOn: formatDate((quote.sentAt ?? quote.createdAt).toISOString(), quote.location.timeZone),
    validUntil: formatCalendarDate(quote.validUntil.toISOString().slice(0, 10)),
    currency: quote.currency,
    customer: { name: quote.customer.displayName, address: (quote.address?.address ?? quote.customer.addresses[0]?.address ?? null) as PdfAddress | null },
    lines: quote.lines.map((line) => ({ description: line.description, quantity: line.quantity.toString(), unitPrice: line.unitPrice, discount: line.discount, total: line.total })),
    subtotal: quote.subtotal,
    discount: totals.discount,
    taxTotal: quote.taxTotal,
    taxes: totals.taxes,
    total: quote.total,
    message: quote.message,
  };
  return { number: quote.number, revision: quote.revision, document };
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * The bytes of the stored PDF of a quote. They must have the checksum that the quote keeps: a file that differs is a
 * defect, and nothing is sent or served from it.
 */
async function readChecked(file: { storageKey: string; checksum: string | null }) {
  const content = await fileStore().read(file.storageKey);
  if (sha256(content) !== file.checksum) throw new Error(`The stored PDF ${file.storageKey} does not have its checksum.`);
  return content;
}

/**
 * The PDF of a sent quote, made once: later calls return the same file. Two renders of one quote differ in their bytes,
 * because the PDF holds the time it was made. So the key holds the checksum: a second worker that makes it at the same
 * time writes another file, and only the row that commits first names one. The other file is never read. The quote
 * keeps the file and its SHA-256, which acceptance proves.
 * Cost: one render and one write to the file store the first time; reads afterwards.
 */
export async function quotePdf(tenantId: string, quoteId: string, now: Date) {
  const made = await withTenant(tenantId, async (tx) => {
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { pdfFile: true } });
    return quote.pdfFile ? { file: quote.pdfFile, content: await readChecked(quote.pdfFile) } : null;
  });
  if (made) return made;
  const { number, revision, document } = await withTenant(tenantId, (tx) => documentOf(tx, tenantId, quoteId));
  const content = await renderQuotePdf(document);
  const checksum = sha256(content);
  const storageKey = `${tenantId}/quotes/${quoteId}/${checksum}.pdf`;
  await fileStore().write({ key: storageKey, content, contentType: PDF_TYPE });
  const file = await withTenant(tenantId, async (tx) => {
    await tx.$executeRaw`select 1 from quote where id = ${quoteId}::uuid for update`;
    const current = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { pdfFile: true } });
    if (current.pdfFile) return current.pdfFile;
    const row = await tx.fileObject.create({
      data: {
        id: newId(),
        tenantId,
        storageKey,
        name: `${number}${revision > 1 ? `-${revision}` : ""}.pdf`,
        mimeType: PDF_TYPE,
        sizeBytes: BigInt(content.length),
        checksum,
        // The server made it, so it is checked.
        scanState: "clean",
        uploadedByType: "system",
        createdAt: now,
        updatedAt: now,
      },
    });
    await tx.quote.update({ where: { id: quoteId }, data: { pdfFileId: row.id, pdfChecksum: checksum } });
    return row;
  });
  // Another worker was first: its file and checksum count, not these bytes.
  return { file, content: file.storageKey === storageKey ? content : await readChecked(file) };
}

/** The column of each email of a quote that records when it went out, so a repeated event sends nothing (#571). */
type EmailedColumn = "emailedAt" | "acceptedEmailedAt";

/**
 * Reads what the email of a quote needs, or NOT_SERVING, or null when the quote was never sent. `send` is false when the
 * quote is no longer in one of `statuses`, or this email already went out: then only the PDF is made.
 */
async function emailOf(tenantId: string, quoteId: string, statuses: readonly string[], emailed: EmailedColumn, now: Date) {
  return withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true, status: true } });
    if (tenant.status !== SERVING_STATUS) return NOT_SERVING;
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { customer: { select: { displayName: true } }, location: true } });
    if (!quote.sentAt) return null;
    // A quote revised, withdrawn or expired before the worker came still gets its PDF, but no email (#571). A quote
    // approved after its last day expires at once, and is not emailed either.
    const send = statuses.includes(quote.status) && quote[emailed] === null;
    const to = send ? await mainEmail(tx, quote.customerId) : null;
    const brand = await documentBranding(tx, tenantId);
    return {
      to,
      quote,
      brand,
      contact: await readContact(tx),
      address: addressLines(quote.location.address as PdfAddress | null).join("\n"),
      link: send ? await linkFor(tx, { id: tenantId, slug: tenant.slug }, "q", quoteId, now) : null,
    };
  });
}

/**
 * Sends one email of a quote with its PDF, once: the column `emailed` records it. The bus delivers an event at least
 * once, so a repeat after the email went out sends nothing. A worker that stops between the email and the record still
 * sends it twice. Cost: one update of the quote after the email.
 */
async function sendWithPdf(
  event: DomainEvent,
  statuses: readonly string[],
  emailed: EmailedColumn,
  texts: (values: Record<string, string>, link: string | null) => { subject: string; text: string },
) {
  const { tenantId } = event;
  const quoteId = event.entity.id;
  const now = new Date();
  const email = await emailOf(tenantId, quoteId, statuses, emailed, now);
  // A company that is closing or deleted sends nothing to its customers, and no PDF is made (#325).
  if (email === NOT_SERVING) return;
  if (!email) return;
  // The PDF is made also without an email of the customer: the link opens it, and acceptance proves its checksum.
  const { file, content } = await quotePdf(tenantId, quoteId, now);
  if (!email.to) return;
  const { quote, brand } = email;
  const values = {
    name: quote.customer.displayName,
    number: quote.number,
    company: brand.name,
    total: formatMoney(quote.total, quote.currency),
    validUntil: formatCalendarDate(quote.validUntil.toISOString().slice(0, 10)),
    address: email.address,
    questions: questionsLine(email.contact, brand.name),
  };
  try {
    await (await emailSenderFor(tenantId)).send({ to: email.to, fromName: brand.name, ...texts(values, email.link), attachments: [{ fileName: file.name, contentType: PDF_TYPE, content }] });
  } catch (error) {
    log.warn("Quote email failed, tried again later", { quoteId, eventId: event.id, type: event.type });
    throw error;
  }
  await withTenant(tenantId, (tx) => tx.quote.update({ where: { id: quoteId }, data: { [emailed]: new Date() } }));
}

/** Sends a sent quote to the main email of its customer, with the PDF and the link. */
export async function sendQuote(event: DomainEvent): Promise<void> {
  if (event.data.to !== "sent") return;
  await sendWithPdf(event, ["sent"], "emailedAt", (values, link) => ({
    subject: t("emails.quote.subject", values),
    text: link ? t("emails.quote.body", { ...values, link }) : t("emails.quote.bodyNoLink", values),
  }));
}

/** Sends the accepted quote back to the customer, with the PDF they accepted. */
export async function sendQuoteAccepted(event: DomainEvent): Promise<void> {
  await sendWithPdf(event, ["accepted"], "acceptedEmailedAt", (values) => ({ subject: t("emails.quoteAccepted.subject", values), text: t("emails.quoteAccepted.body", values) }));
}

/**
 * Makes the PDFs that a closing company skipped (#571, option c of the team): quotes still `sent` whose event found the
 * company not serving. They are made when the closing is cancelled, from their frozen lines. No
 * email goes out: the customers may have waited days, and the company decides whether to send the quote again.
 * Cost: one read of the quotes, then one render and one write to the file store per quote without a PDF.
 */
export async function makeSkippedQuotePdfs(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const missing = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { status: true } });
    // Closed again before this ran: the next cancel makes them.
    if (tenant.status !== SERVING_STATUS) return [];
    return tx.quote.findMany({ where: { status: "sent", pdfFileId: null }, select: { id: true } });
  });
  for (const quote of missing) await quotePdf(tenantId, quote.id, new Date());
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerQuoteHandlers(bus: EventBus): void {
  for (const type of SENT_EVENTS) bus.on(type, sendQuote);
  bus.on(ACCEPTED_EVENT, sendQuoteAccepted);
  bus.on(CLOSURE_CANCELLED_EVENT, makeSkippedQuotePdfs);
}
