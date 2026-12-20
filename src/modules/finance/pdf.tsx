import { Document, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import { rateToPercent } from "@/modules/catalog/rules";
import { formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { paidOf } from "./rules";

// The PDF of an invoice (MVP-B8): name, address, phone and email (#243) of the company, number, dates, customer, lines, tax, total and
// balance. A logo comes in the pilot. The texts come from the message files.

/** An address as the database keeps it. */
interface Address {
  line1: string;
  line2?: string | null;
  city: string;
  region?: string | null;
  postalCode?: string | null;
}

export interface InvoiceDocument {
  /** Phone and email are empty when the company has not given them. */
  company: { name: string; address: Address | null; phone: string; email: string };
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
const GREY = "#555555";
// Shares of the width of a line: description, quantity, unit price, discount, amount.
const COLUMNS = [4, 1, 1.5, 1.5, 1.5];

const styles = StyleSheet.create({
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
});

/** The lines of an address: street, second line, and city with region and postal code. The email of an invoice uses them too. */
export const addressLines = (address: Address | null) =>
  address ? [address.line1, address.line2, [address.city, address.region, address.postalCode].filter(Boolean).join(" ")].filter((line): line is string => Boolean(line)) : [];

/** The lines under the name of the company: its address, then its phone and email when it gave them (#243). */
export const companyLines = (company: InvoiceDocument["company"]) => [...addressLines(company.address), company.phone, company.email].filter(Boolean);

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
    <Document title={t("invoicePdf.title", { number: invoice.number })} author={invoice.company.name}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View>
            <Text style={styles.strong}>{invoice.company.name}</Text>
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
          <View key={index} style={styles.row} wrap={false}>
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
