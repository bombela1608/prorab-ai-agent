import Link from "next/link";
import { FilePen } from "lucide-react";
import { RowIcon } from "@/ui/row-icon";
import type { WaitingQuotesQuery } from "@/generated/graphql/staff";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { daysLeft, daysSent, endsSoon, waitingQuotes } from "./dashboard-quotes-model";

type Quote = WaitingQuotesQuery["quotes"]["nodes"][number];

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-4 font-semibold text-text hover:bg-surface-muted";
const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 min-h-control-touch";

const sentText = (days: number) => (days === 0 ? t("start.quoteSentToday") : days === 1 ? t("start.quoteSentOneDay") : t("start.quoteSentDays", { days }));
const leftText = (days: number) => (days === 0 ? t("start.quoteLastDay") : days === 1 ? t("start.quoteOneDayLeft") : t("start.quoteDaysLeft", { days }));

/**
 * "Quotes with customers" of the dashboard (PILOT-F7.D15, #525): up to 5 sent quotes without an answer, oldest first,
 * each with its customer, total, days since it was sent, whether the customer opened it, and days left. `total` is the
 * count of the list. `canOpen`: the person may open the quotes pages; else rows are plain. `newQuote`: where a quote
 * starts, for the empty state, or null.
 */
export function DashboardQuotes({
  quotes,
  total,
  state = "ready",
  slug,
  zone,
  now,
  canOpen,
  newQuote,
  className,
}: {
  quotes: Quote[];
  total: number;
  state?: DashboardBlockState;
  slug: string;
  zone: string;
  now: number;
  canOpen: boolean;
  newQuote: string | null;
  className?: string;
}) {
  const base = `/t/${encodeURIComponent(slug)}/quotes`;
  const rows = waitingQuotes(quotes);
  const empty = {
    text: t("start.noQuotesWaiting"),
    action: newQuote ? (
      <Link href={newQuote} className={LINK_BUTTON}>
        {t("start.newQuote")}
      </Link>
    ) : undefined,
  };
  return (
    <DashboardBlock
      title={t("start.quotesTitle")}
      href={canOpen ? `${base}?view=open` : undefined}
      badge={state === "ready" && total > 0 ? <span className="rounded-full border border-border px-2 py-0.5 text-sm font-medium text-text-muted">{t("start.quotesCount", { count: total })}</span> : undefined}
      state={state}
      empty={rows.length === 0 ? empty : null}
      size="tall"
      className={className}
    >
      <ul className="divide-y divide-border">
        {rows.map((quote) => {
          const content = (
            <>
              <span className="flex min-w-0 items-center gap-3">
                <RowIcon>
                  <FilePen size={18} />
                </RowIcon>
                <span className="min-w-0">
                <span className="font-medium text-text">{quote.number}</span> <span className="text-text-muted">· {quote.customer.displayName}</span>
                <span className="block text-sm text-text-muted">
                  {sentText(daysSent(quote, zone, now))} · {leftText(daysLeft(quote, zone, now))}
                </span>
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {endsSoon(quote, zone, now) && <StatusBadge machine="quoteValidity" state="ENDS_SOON" label={t("start.quoteEndsSoon")} />}
                <StatusBadge machine="quoteSeen" state={quote.viewedAt ? "OPENED" : "NOT_OPENED"} label={quote.viewedAt ? t("start.quoteOpened") : t("start.quoteNotOpened")} />
                <span className="font-medium tabular-nums text-text">{formatMoney(quote.total.amount, quote.total.currency)}</span>
              </span>
            </>
          );
          return (
            <li key={quote.id}>
              {canOpen ? (
                <Link href={`${base}/${encodeURIComponent(quote.id)}`} className={`${ROW} hover:bg-surface-muted`}>
                  {content}
                </Link>
              ) : (
                <div className={ROW}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </DashboardBlock>
  );
}
