import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { RowIcon } from "@/ui/row-icon";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { APPROVALS_SHOWN } from "./approvals-model";


type Money = { amount: string; currency: string };

/** A quote that waits for the person's approval, as the block shows it. */
export interface WaitingQuote {
  id: string;
  number: string;
  customer: string;
  total: Money;
  author: string;
  /** The discount of all lines, or null without one. */
  discount: Money | null;
}

/**
 * "To approve" (PILOT-F7 D11, #495): up to 5 quotes in `pending_approval` that the person may approve, each with
 * number, customer, total, author and discount, each opening its quote. Hidden without `quote.approve` and when nothing
 * waits.
 */
export function ApprovalsBlock({
  quotes,
  total,
  slug,
  allowed,
  state = "ready",
  className,
}: {
  quotes: WaitingQuote[];
  total: number;
  slug: string;
  allowed: boolean;
  state?: DashboardBlockState;
  className?: string;
}) {
  if (!allowed || (state === "ready" && quotes.length === 0)) return null;
  const base = `/t/${encodeURIComponent(slug)}/quotes`;
  const money = (value: Money) => formatMoney(value.amount, value.currency);
  return (
    <DashboardBlock
      title={t("start.approvals")}
      href={`${base}?view=toApprove`}
      linkLabel={t("start.approvalsAll")}
      badge={state === "ready" ? <span className="rounded-full bg-surface-muted px-2 text-sm font-medium text-text">{total}</span> : undefined}
      state={state}
      className={className}
    >
      <ul className="divide-y divide-border">
        {quotes.slice(0, APPROVALS_SHOWN).map((quote) => (
          <li key={quote.id}>
            <Link href={`${base}/${quote.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-muted">
              <RowIcon tone="warning">
                <BadgeCheck size={18} />
              </RowIcon>
              <span className="flex min-w-0 flex-col gap-1">
              <span>
                <span className="font-medium text-text">{quote.number}</span>{" "}
                <span className="text-text-muted">· {t("start.approvalRow", { customer: quote.customer, total: money(quote.total) })}</span>
              </span>
              <span className="text-sm text-text-muted">
                {t("start.approvalBy", { author: quote.author })} · {quote.discount ? t("start.approvalDiscount", { discount: money(quote.discount) }) : t("start.approvalNoDiscount")}
              </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardBlock>
  );
}
