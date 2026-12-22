import { t } from "@/ui/messages";

export interface CustomerLine {
  description: string;
  quantity: string;
  unitPrice: { amount: string; currency: string };
  total: { amount: string; currency: string };
}

/**
 * The lines of an order, quote or invoice with the sums below them. Fixed columns that wrap long descriptions, so the
 * table fits a phone of 320 px.
 */
export function LinesCard({ caption, lines, sums, money }: { caption: string; lines: CustomerLine[]; sums: { label: string; value: string; strong?: boolean }[]; money: (value: { amount: string; currency: string }) => string }) {
  return (
    <section className="rounded-card border border-border bg-surface p-4">
      <table className="w-full table-fixed text-left text-base [overflow-wrap:anywhere]">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col />
          <col className="w-12" />
          <col className="w-24" />
        </colgroup>
        <thead className="text-sm text-text-muted">
          <tr>
            <th scope="col" className="pb-2 pr-2 font-medium">
              {t("portal.quote.line")}
            </th>
            <th scope="col" className="pb-2 pr-2 text-right font-medium">
              <abbr title={t("portal.quote.quantity")} className="no-underline">
                {t("portal.quote.quantityShort")}
              </abbr>
            </th>
            <th scope="col" className="pb-2 text-right font-medium">
              {t("portal.quote.lineTotal")}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index} className="border-t border-border align-top">
              <td className="py-2 pr-2">
                {line.description}
                <span className="block text-sm text-text-muted">{t("portal.quote.each", { price: money(line.unitPrice) })}</span>
              </td>
              <td className="py-2 pr-2 text-right">{line.quantity}</td>
              <td className="py-2 text-right">{money(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-3">
        {sums.map((sum) => (
          <div key={sum.label} className="contents">
            <dt className={sum.strong ? "text-lg font-semibold" : undefined}>{sum.label}</dt>
            <dd className={sum.strong ? "text-right text-lg font-semibold" : "text-right"}>{sum.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
