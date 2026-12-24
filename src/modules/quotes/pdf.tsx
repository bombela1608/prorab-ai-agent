import { Document, Image, Page, renderToBuffer, Text, View } from "@react-pdf/renderer";
import { rateToPercent } from "@/modules/catalog/rules";
import { oneLine } from "@/platform/email";
import { addressLines, companyLines, keepRowTogether, logoSource, pdfStyles as styles, type PdfAddress, type PdfCompany } from "@/modules/finance/pdf";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";

// The PDF of a sent quote (PILOT-B4, #418): logo and name of the company with its address, phone and email, number and
// revision, the day it was sent and its last day, customer, lines, discounts, tax and total, and the message. The worker
// makes it once when the quote is sent; its checksum is what the customer accepts. Built like the invoice PDF.

export interface QuoteDocument {
  company: PdfCompany;
  number: string;
  revision: number;
  /** The day it was sent and its last day, as dates in the time zone of its location. */
  sentOn: string;
  validUntil: string;
  currency: string;
  customer: { name: string; address: PdfAddress | null };
  lines: { description: string; quantity: string; unitPrice: bigint; discount: bigint; total: bigint }[];
  subtotal: bigint;
  discount: bigint;
  taxTotal: bigint;
  /** Tax of each rate, highest first; a rate of zero is left out. */
  taxes: { rate: string; tax: bigint }[];
  total: bigint;
  message: string | null;
}

// Shares of the width of a line: description, quantity, unit price, discount, amount. As on the invoice.
const COLUMNS = [4, 1, 1.5, 1.5, 1.5];

/** The title: "Quote Q-7", and "Quote Q-7, revision 2" from the second revision on. */
export const quoteTitle = (quote: Pick<QuoteDocument, "number" | "revision">) =>
  quote.revision > 1 ? t("quotePdf.titleRevision", { number: quote.number, revision: quote.revision }) : t("quotePdf.title", { number: quote.number });

/** The rows above the total: the discounts already in the line amounts, the subtotal and the tax of each rate. */
export function quoteTotalRows(quote: Pick<QuoteDocument, "currency" | "subtotal" | "discount" | "taxTotal" | "taxes">): [string, string][] {
  const money = (cents: bigint) => formatMoney(cents, quote.currency);
  return [
    ...(quote.discount > BigInt(0) ? [[t("invoicePdf.lineDiscounts"), `−${money(quote.discount)}`] as [string, string]] : []),
    [t("invoicePdf.subtotal"), money(quote.subtotal)],
    ...(quote.taxes.length > 0
      ? quote.taxes.map((entry) => [t("invoicePdf.taxAt", { rate: rateToPercent(entry.rate) }), money(entry.tax)] as [string, string])
      : [[t("invoicePdf.tax"), money(quote.taxTotal)] as [string, string]]),
  ];
}

function Cell({ index, children, head = false }: { index: number; children: string; head?: boolean }) {
  return <Text style={[{ flex: COLUMNS[index] }, index > 0 ? styles.right : {}, head ? styles.label : {}]}>{children}</Text>;
}

function QuotePdf({ quote }: { quote: QuoteDocument }) {
  const money = (cents: bigint) => formatMoney(cents, quote.currency);
  const { brand } = quote.company;
  return (
    <Document title={quoteTitle(quote)} author={brand.name}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- an image of a PDF has no alternative text */}
            {brand.logo && <Image src={logoSource(brand.logo)} style={styles.logo} />}
            <Text style={styles.strong}>{brand.name}</Text>
            {companyLines(quote.company).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
          <View>
            <Text style={styles.title}>{quoteTitle(quote)}</Text>
            <Text>
              {t("quotePdf.sent")}: {quote.sentOn}
            </Text>
            <Text>
              {t("quotePdf.validUntil")}: {quote.validUntil}
            </Text>
          </View>
        </View>
        <View style={styles.block}>
          <Text style={styles.label}>{t("quotePdf.preparedFor")}</Text>
          <Text style={styles.strong}>{oneLine(quote.customer.name)}</Text>
          {addressLines(quote.customer.address).map((line) => (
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
        {quote.lines.map((line, index) => (
          <View key={index} style={styles.row} wrap={!keepRowTogether(line.description)}>
            <Cell index={0}>{line.description}</Cell>
            <Cell index={1}>{line.quantity}</Cell>
            <Cell index={2}>{money(line.unitPrice)}</Cell>
            <Cell index={3}>{line.discount > BigInt(0) ? money(line.discount) : ""}</Cell>
            <Cell index={4}>{money(line.total)}</Cell>
          </View>
        ))}
        <View style={styles.totals}>
          {quoteTotalRows(quote).map(([term, value]) => (
            <View key={term} style={styles.totalRow}>
              <Text>{term}</Text>
              <Text>{value}</Text>
            </View>
          ))}
          <View style={styles.totalRow}>
            <Text style={styles.strong}>{t("invoicePdf.total")}</Text>
            <Text style={styles.strong}>{money(quote.total)}</Text>
          </View>
        </View>
        {quote.message && (
          <View style={styles.message}>
            <Text>{quote.message}</Text>
          </View>
        )}
      </Page>
    </Document>
  );
}

/** The PDF of a quote as bytes. */
export async function renderQuotePdf(quote: QuoteDocument): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(<QuotePdf quote={quote} />));
}
