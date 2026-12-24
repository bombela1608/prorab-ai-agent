import Link from "next/link";
import type { QuoteFieldsFragment } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { t } from "@/ui/messages";
import { leadHref } from "../../leads/lead-shared";
import { orderHref, planVisitHref } from "../../orders/order-paths";

const LINK_BUTTON = "inline-flex min-h-control items-center rounded-control px-4 font-medium";
const FIELD = "min-h-control min-w-0 flex-1 rounded-control border border-border-input bg-surface px-3 text-base";

/**
 * Where a quote leads on (PILOT-F4): the order an accepted quote made, with "Plan visit" while the order waits for its
 * visit; the lead the quote started from; and the link of a sent quote, to copy into a message of one's own.
 */
export function QuoteWayOn({ slug, quote, onCopy }: { slug: string; quote: Pick<QuoteFieldsFragment, "status" | "order" | "lead" | "publicUrl">; onCopy: (url: string) => void }) {
  const link = quote.status === "SENT" ? (quote.publicUrl ?? null) : null;
  return (
    <>
      {quote.status === "ACCEPTED" && quote.order && (
        <Callout
          tone="success"
          title={t("quotes.orderMade", { number: quote.order.number })}
          action={
            <div className="flex flex-wrap gap-2">
              {/* A request waits for its visit; "Plan visit" opens planning on the order at once. */}
              {quote.order.status === "REQUESTED" && (
                <Link href={planVisitHref(slug, quote.order.id)} className={`${LINK_BUTTON} bg-brand text-on-brand`}>
                  {t("quotes.planVisit")}
                </Link>
              )}
              <Link href={orderHref(slug, quote.order.id)} className={`${LINK_BUTTON} border border-border-input bg-surface text-text hover:bg-surface-muted`}>
                {t("quotes.openOrder", { number: quote.order.number })}
              </Link>
            </div>
          }
        >
          {t(quote.order.status === "REQUESTED" ? "quotes.orderWaits" : "quotes.orderOn")}
        </Callout>
      )}
      {quote.lead && (
        <p className="text-sm">
          {t("quotes.fromLead")}{" "}
          <Link href={leadHref(slug, quote.lead.id)} className="text-brand underline">
            {quote.lead.contactName || t("quotes.leadUnnamed")}
          </Link>
        </p>
      )}
      {link && (
        <section aria-labelledby="quote-link" className="flex flex-col gap-2">
          <h2 id="quote-link" className="text-lg font-semibold">
            {t("quotes.link")}
          </h2>
          <p className="text-sm text-text-muted">{t("quotes.linkHint")}</p>
          <div className="flex flex-wrap gap-2">
            {/* Readable, so the link can be selected by hand where copying is not allowed. */}
            <input readOnly aria-labelledby="quote-link" value={link} onFocus={(event) => event.currentTarget.select()} className={FIELD} />
            <Button onClick={() => onCopy(link)}>{t("quotes.copyLink")}</Button>
          </div>
        </section>
      )}
    </>
  );
}
