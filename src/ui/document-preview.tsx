import { formatAddress, formatCalendarDate, formatMoney } from "./format";
import { t } from "./messages";

export interface PreviewLine {
  key: string;
  description: string;
  quantity: string;
  /** In cents. */
  total: string;
}

/**
 * A document as the customer gets it: for whom, the address, the lines with their totals, the sums, the last day and
 * the message. The page draws it before sending; the PDF follows the same order. See docs/ui/components.md.
 */
export function DocumentPreview({
  title,
  customer,
  address,
  lines,
  sums,
  currency,
  validUntil,
  message,
}: {
  title: string;
  customer: string;
  address: { line1: string; line2?: string | null; city: string; region?: string | null; postalCode?: string | null } | null;
  lines: PreviewLine[];
  /** Label and amount in cents; the last one is the total. */
  sums: { label: string; amount: string }[];
  currency: string;
  validUntil: string;
  message: string | null;
}) {
  return (
    <article aria-label={title} className="flex flex-col gap-4 rounded-card border border-border bg-surface p-4 sm:p-6">
      <h3 className="text-xl font-semibold">{title}</h3>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-text-muted">{t("quotes.for")}</dt>
        <dd>{customer}</dd>
        <dt className="text-text-muted">{t("quotes.address")}</dt>
        <dd>{address ? formatAddress(address) : t("quotes.noAddress")}</dd>
        <dt className="text-text-muted">{t("quotes.validUntil")}</dt>
        <dd>{formatCalendarDate(validUntil)}</dd>
      </dl>
      <ul className="flex flex-col divide-y divide-border">
        {lines.map((line) => (
          <li key={line.key} className="flex justify-between gap-4 py-2">
            <span>
              {line.description} × {line.quantity}
            </span>
            <span className="tabular-nums">{formatMoney(line.total, currency)}</span>
          </li>
        ))}
      </ul>
      <dl className="ml-auto grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right tabular-nums">
        {sums.map((sum, index) => (
          <div key={sum.label} className="contents">
            <dt className={index === sums.length - 1 ? "font-semibold" : undefined}>{sum.label}</dt>
            <dd className={index === sums.length - 1 ? "font-semibold" : undefined}>{formatMoney(sum.amount, currency)}</dd>
          </div>
        ))}
      </dl>
      {message && <p className="whitespace-pre-line">{message}</p>}
    </article>
  );
}
