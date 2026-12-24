import { Document, Image, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { DocumentBranding } from "@/modules/branding/documents";
import { rateToPercent } from "@/modules/catalog/rules";
import { formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { paidOf } from "./rules";

// The PDF of an invoice (MVP-B8): logo and display name (#418), address, phone and email (#243) of the company, number,
// dates, customer, lines, tax, total and balance. The texts come from the message files. The quote PDF and the credit
// note PDF (PILOT-B5) use its parts.

/** An address as the database keeps it. */
export interface PdfAddress {
  line1: string;
  line2?: string | null;
  city: string;
  region?: string | null;
  postalCode?: string | null;
}

type Address = PdfAddress;

/** The company at the top of a PDF. Phone and email are empty when the company has not given them. */
export interface PdfCompany {
  /** Name, legal name and logo, as the look of the company was when the PDF was made (#418). */
  brand: DocumentBranding;
  address: Address | null;
  phone: string;
  email: string;
}

export interface InvoiceDocument {
  company: PdfCompany;
  number: string;
  /** Name of the job of the order, when it has one. */
  job: string | null;
  issuedAt: Date;
  dueAt: Date;
  timeZone: string;
  currency: string;
  customer: { name: string; address: Address | null };
  lines: { description: string; quantity: string; unitPrice: bigint; discount: bigint; total: bigint }[];
  /** Status of the invoice, as stored: what was paid follows it (paidOf). */
  status: string;
  subtotal: bigint;
  /** Sum of the discounts of the lines, which their amounts already have taken off. */
  discount: bigint;
  taxTotal: bigint;
  /** Tax of each rate, highest first; a rate of zero is left out. */
  taxes: { rate: string; tax: bigint }[];
  total: bigint;
  balance: bigint;
}

// Sizes in points, the unit of PDF.
const FONT = 10;
const SMALL = 8;
const TITLE = 18;
const GAP = 16;
const PAGE_MARGIN = 48;
const RULE = 0.5;
/** Largest size of a logo, so a tall or wide one keeps its proportions inside this box. */
const LOGO_HEIGHT = 48;
const LOGO_WIDTH = 160;
const GREY = "#555555";
// Shares of the width of a line: description, quantity, unit price, discount, amount.
const COLUMNS = [4, 1, 1.5, 1.5, 1.5];

/** A row of a line stays on one page up to this many lines of text: about a sixth of a page. */
const KEPT_ROW_LINES = 10;
/** About how many characters fit on one line of the description column. */
const DESCRIPTION_LINE_CHARS = 40;

/**
 * Whether the row of a line stays on one page. A longer row may break across pages: a row that is kept together and is
 * taller than the page loses the text that does not fit (#571).
 */
export function keepRowTogether(description: string): boolean {
  const lines = description.split("\n").reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / DESCRIPTION_LINE_CHARS)), 0);
  return lines <= KEPT_ROW_LINES;
}

/** The styles of the PDFs of invoices and quotes. */
export const pdfStyles = StyleSheet.create({
  page: { padding: PAGE_MARGIN, fontSize: FONT, fontFamily: "Helvetica" },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: GAP * 2 },
  title: { fontSize: TITLE, fontFamily: "Helvetica-Bold" },
  label: { fontSize: SMALL, color: GREY },
  block: { marginBottom: GAP },
  row: { flexDirection: "row", paddingVertical: 4, borderBottomWidth: RULE, borderBottomColor: GREY },
  headRow: { flexDirection: "row", paddingVertical: 4, borderBottomWidth: RULE * 2 },
  right: { textAlign: "right" },
  totals: { marginTop: GAP, marginLeft: "auto", width: "45%" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  strong: { fontFamily: "Helvetica-Bold" },
  logo: { maxHeight: LOGO_HEIGHT, maxWidth: LOGO_WIDTH, objectFit: "contain", marginBottom: GAP / 2 },
  message: { marginTop: GAP * 2 },
});
const styles = pdfStyles;

/** The logo of the company as the PDF library takes it. */
export const logoSource = (logo: NonNullable<DocumentBranding["logo"]>) => ({ data: Buffer.from(logo.content), format: logo.mimeType === "image/png" ? ("png" as const) : ("jpg" as const) });

/** The lines of an address: street, second line, and city with region and postal code. The email of an invoice uses them too. */
export const addressLines = (address: Address | null) =>
  address ? [address.line1, address.line2, [address.city, address.region, address.postalCode].filter(Boolean).join(" ")].filter((line): line is string => Boolean(line)) : [];

/**
 * The lines under the name of the company: its legal name when the display name differs (#418), its address, then its
 * phone and email when it gave them (#243).
 */
export const companyLines = (company: PdfCompany) =>
  [company.brand.legalName !== company.brand.name ? company.brand.legalName : "", ...addressLines(company.address), company.phone, company.email].filter(Boolean);

/**
 * The rows above the balance due, as on the invoice page (#357): the discounts already in the line amounts, the subtotal,
 * the tax of each rate, the total and what was paid.
 */
export function totalRows(invoice: Pick<InvoiceDocument, "status" | "currency" | "subtotal" | "discount" | "taxTotal" | "taxes" | "total" | "balance">): [string, string][] {
  const money = (cents: bigint) => formatMoney(cents, invoice.currency);
  return [
    ...(invoice.discount > BigInt(0) ? [[t("invoicePdf.lineDiscounts"), `−${money(invoice.discount)}`] as [string, string]] : []),
    [t("invoicePdf.subtotal"), money(invoice.subtotal)],
    ...(invoice.taxes.length > 0
      ? invoice.taxes.map((entry) => [t("invoicePdf.taxAt", { rate: rateToPercent(entry.rate) }), money(entry.tax)] as [string, string])
      : [[t("invoicePdf.tax"), money(invoice.taxTotal)] as [string, string]]),
    [t("invoicePdf.total"), money(invoice.total)],
    [t("invoicePdf.paid"), money(paidOf(invoice.status, invoice.total, invoice.balance))],
  ];
}

function Cell({ index, children, head = false }: { index: number; children: string; head?: boolean }) {
  return <Text style={[{ flex: COLUMNS[index] }, index > 0 ? styles.right : {}, head ? styles.label : {}]}>{children}</Text>;
}

function InvoicePdf({ invoice }: { invoice: InvoiceDocument }) {
  const money = (cents: bigint) => formatMoney(cents, invoice.currency);
  const day = (date: Date) => formatDate(date.toISOString(), invoice.timeZone);
  return (
    <Document title={t("invoicePdf.title", { number: invoice.number })} author={invoice.company.brand.name}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- an image of a PDF has no alternative text */}
            {invoice.company.brand.logo && <Image src={logoSource(invoice.company.brand.logo)} style={styles.logo} />}
            <Text style={styles.strong}>{invoice.company.brand.name}</Text>
            {companyLines(invoice.company).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
          <View>
            <Text style={styles.title}>{t("invoicePdf.title", { number: invoice.number })}</Text>
            <Text>
              {t("invoicePdf.issued")}: {day(invoice.issuedAt)}
            </Text>
            <Text>
              {t("invoicePdf.due")}: {day(invoice.dueAt)}
            </Text>
            {invoice.job && (
              <Text>
                {t("invoicePdf.job")}: {invoice.job}
              </Text>
            )}
          </View>
        </View>
        <View style={styles.block}>
          <Text style={styles.label}>{t("invoicePdf.billTo")}</Text>
          <Text style={styles.strong}>{invoice.customer.name}</Text>
          {addressLines(invoice.customer.address).map((line) => (
            <Text key={line}>{line}</Text>
          ))}
        </View>
        <View style={styles.headRow}>
          {(["description", "quantity", "unitPrice", "discount", "amount"] as const).map((key, index) => (
            <Cell key={key} index={index} head>
              {t(`invoicePdf.${key}`)}
            </Cell>
          ))}
        </View>
        {invoice.lines.map((line, index) => (
          <View key={index} style={styles.row} wrap={!keepRowTogether(line.description)}>
            <Cell index={0}>{line.description}</Cell>
            <Cell index={1}>{line.quantity}</Cell>
            <Cell index={2}>{money(line.unitPrice)}</Cell>
            <Cell index={3}>{line.discount > BigInt(0) ? money(line.discount) : ""}</Cell>
            <Cell index={4}>{money(line.total)}</Cell>
          </View>
        ))}
        <View style={styles.totals}>
          {totalRows(invoice).map(([term, value]) => (
            <View key={term} style={styles.totalRow}>
              <Text>{term}</Text>
              <Text>{value}</Text>
            </View>
          ))}
          <View style={styles.totalRow}>
            <Text style={styles.strong}>{t("invoicePdf.balance")}</Text>
            <Text style={styles.strong}>{money(invoice.balance)}</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

/** The PDF of an invoice as bytes. */
export async function renderInvoicePdf(invoice: InvoiceDocument): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(<InvoicePdf invoice={invoice} />));
}

/** What the PDF of a credit note shows: the company and the customer as on its invoice, and the money given back. */
export interface CreditNoteDocument {
  company: PdfCompany;
  number: string;
  invoiceNumber: string;
  issuedAt: Date;
  timeZone: string;
  currency: string;
  customer: { name: string; address: Address | null };
  reason: string;
  /** Tax included. */
  amount: bigint;
  tax: bigint;
}

/** The rows of a credit note: the amount before tax, the tax, and the total credited. */
export function creditNoteRows(note: Pick<CreditNoteDocument, "currency" | "amount" | "tax">): [string, string][] {
  const money = (cents: bigint) => formatMoney(cents, note.currency);
  return [
    [t("creditNotePdf.subtotal"), money(note.amount - note.tax)],
    [t("creditNotePdf.tax"), money(note.tax)],
  ];
}

function CreditNotePdf({ note }: { note: CreditNoteDocument }) {
  const title = t("creditNotePdf.title", { number: note.number });
  return (
    <Document title={title} author={note.company.brand.name}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- an image of a PDF has no alternative text */}
            {note.company.brand.logo && <Image src={logoSource(note.company.brand.logo)} style={styles.logo} />}
            <Text style={styles.strong}>{note.company.brand.name}</Text>
            {companyLines(note.company).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
          <View>
            <Text style={styles.title}>{title}</Text>
            <Text>
              {t("creditNotePdf.issued")}: {formatDate(note.issuedAt.toISOString(), note.timeZone)}
            </Text>
            <Text>
              {t("creditNotePdf.invoice")}: {note.invoiceNumber}
            </Text>
          </View>
        </View>
        <View style={styles.block}>
          <Text style={styles.label}>{t("creditNotePdf.creditTo")}</Text>
          <Text style={styles.strong}>{note.customer.name}</Text>
          {addressLines(note.customer.address).map((line) => (
            <Text key={line}>{line}</Text>
          ))}
        </View>
        <View style={styles.block}>
          <Text style={styles.label}>{t("creditNotePdf.reason")}</Text>
          <Text>{note.reason}</Text>
        </View>
        <View style={styles.totals}>
          {creditNoteRows(note).map(([term, value]) => (
            <View key={term} style={styles.totalRow}>
              <Text>{term}</Text>
              <Text>{value}</Text>
            </View>
          ))}
          <View style={styles.totalRow}>
            <Text style={styles.strong}>{t("creditNotePdf.total")}</Text>
            <Text style={styles.strong}>{formatMoney(note.amount, note.currency)}</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

/** The PDF of a credit note as bytes. */
export async function renderCreditNotePdf(note: CreditNoteDocument): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(<CreditNotePdf note={note} />));
}

/** What the PDF of a receipt shows: the company, who paid, when, how, for which invoices, and how much. */
export interface ReceiptDocument {
  company: PdfCompany;
  number: string;
  /** The day the money came, as YYYY-MM-DD. */
  receivedOn: string;
  /** cash, check, bank, card or wallet. */
  method: string;
  currency: string;
  customer: { name: string; address: Address | null };
  /** Numbers of the invoices that the money is on when the receipt is made. */
  invoices: string[];
  amount: bigint;
}

/** The rows of a receipt above the amount: the day, the method, and the invoices when the money is on any. */
export function receiptRows(receipt: Pick<ReceiptDocument, "receivedOn" | "method" | "invoices">): [string, string][] {
  const method = (["cash", "check", "bank", "card", "wallet"] as const).find((known) => known === receipt.method);
  return [
    [t("receiptPdf.receivedOn"), formatCalendarDate(receipt.receivedOn)],
    [t("receiptPdf.method"), method ? t(`receiptPdf.methods.${method}`) : receipt.method],
    ...(receipt.invoices.length > 0 ? [[t("receiptPdf.invoices"), receipt.invoices.join(", ")] as [string, string]] : []),
  ];
}

function ReceiptPdf({ receipt }: { receipt: ReceiptDocument }) {
  const title = t("receiptPdf.title", { number: receipt.number });
  return (
    <Document title={title} author={receipt.company.brand.name}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- an image of a PDF has no alternative text */}
            {receipt.company.brand.logo && <Image src={logoSource(receipt.company.brand.logo)} style={styles.logo} />}
            <Text style={styles.strong}>{receipt.company.brand.name}</Text>
            {companyLines(receipt.company).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
          <View>
            <Text style={styles.title}>{title}</Text>
          </View>
        </View>
        <View style={styles.block}>
          <Text style={styles.label}>{t("receiptPdf.receivedFrom")}</Text>
          <Text style={styles.strong}>{receipt.customer.name}</Text>
          {addressLines(receipt.customer.address).map((line) => (
            <Text key={line}>{line}</Text>
          ))}
        </View>
        <View style={styles.totals}>
          {receiptRows(receipt).map(([term, value]) => (
            <View key={term} style={styles.totalRow}>
              <Text>{term}</Text>
              <Text>{value}</Text>
            </View>
          ))}
          <View style={styles.totalRow}>
            <Text style={styles.strong}>{t("receiptPdf.amount")}</Text>
            <Text style={styles.strong}>{formatMoney(receipt.amount, receipt.currency)}</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

/** The PDF of a receipt as bytes. */
export async function renderReceiptPdf(receipt: ReceiptDocument): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(<ReceiptPdf receipt={receipt} />));
}
