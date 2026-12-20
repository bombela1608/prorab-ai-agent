import Link from "next/link";
import type { RecentPaymentsQuery } from "@/generated/graphql/staff";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { formatMoment, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { invoicesHref } from "./invoices/invoice-paths";
import { paymentHref, type PaymentPages } from "./recent-payments-model";

type Payment = RecentPaymentsQuery["payments"]["nodes"][number];

const ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3";
const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/**
 * "Recent payments" of the dashboard (PILOT-F7.D9): the last payments that brought money, each with customer, amount,
 * method and time. One that is not plainly received shows its status as a word. A row opens what the payment paid.
 * `canRecord`: the person may record a payment, which happens on an open invoice, for the empty state. `pages`: the
 * pages a row may open; a row with none is plain text.
 */
export function RecentPayments({
  payments,
  state = "ready",
  slug,
  zone,
  now,
  canRecord,
  pages,
  className,
}: {
  payments: Payment[];
  state?: DashboardBlockState;
  slug: string;
  zone: string;
  now: number;
  canRecord: boolean;
  pages: PaymentPages;
  className?: string;
}) {
  const empty = {
    text: t("start.noPayments"),
    action: canRecord ? (
      <Link href={`${invoicesHref(slug)}?view=open`} className={LINK_BUTTON}>
        {t("start.recordPayment")}
      </Link>
    ) : undefined,
  };
  return (
    <DashboardBlock
      title={t("start.paymentsTitle")}
      href={`/t/${encodeURIComponent(slug)}/payments`}
      state={state}
      empty={payments.length === 0 ? empty : null}
      className={className}
    >
      <ul className="divide-y divide-border">
        {payments.map((payment) => {
          const href = paymentHref(slug, payment, pages);
          const content = (
            <>
              <span className="min-w-0">
                <span className="font-medium text-text">{payment.customer.displayName}</span>{" "}
                <span className="text-sm text-text-muted">
                  · {t(`invoices.method.${payment.method}`)} · {formatMoment(payment.createdAt, zone, undefined, now)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {payment.status !== "SUCCEEDED" && <StatusBadge machine="payment" state={payment.status} />}
                <span className="font-medium tabular-nums text-text">{formatMoney(payment.amount.amount, payment.amount.currency)}</span>
              </span>
            </>
          );
          return (
            <li key={payment.id}>
              {href ? (
                <Link href={href} className={`${ROW} hover:bg-surface-muted`}>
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
