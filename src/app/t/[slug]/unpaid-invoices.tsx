import Link from "next/link";
import type { DashboardQuery } from "@/generated/graphql/staff";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { dueText } from "./invoices/invoice-model";
import { invoiceHref, invoicesHref, newInvoiceHref } from "./invoices/invoice-paths";

type Invoice = DashboardQuery["ownerDashboard"]["topUnpaid"][number];

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/**
 * "Unpaid invoices" of the dashboard (PILOT-F7.D8): up to 5 open invoices, the overdue ones first, each opening its
 * invoice. The total stays on the KPI card. `canCreate`: the person may make invoices, for the empty state.
 */
export function UnpaidInvoices({
  invoices,
  state = "ready",
  slug,
  zone,
  now,
  canCreate,
  className,
}: {
  invoices: Invoice[];
  state?: DashboardBlockState;
  slug: string;
  zone: string;
  now: number;
  canCreate: boolean;
  className?: string;
}) {
  const empty = {
    text: t("start.nothingUnpaid"),
    action: canCreate ? (
      <Link href={newInvoiceHref(slug)} className={LINK_BUTTON}>
        {t("start.createInvoice")}
      </Link>
    ) : undefined,
  };
  return (
    <DashboardBlock title={t("start.unpaidTitle")} href={`${invoicesHref(slug)}?view=open`} state={state} empty={invoices.length === 0 ? empty : null} className={className}>
      <ul className="divide-y divide-border">
        {invoices.map((invoice) => (
          <li key={invoice.id}>
            <Link href={invoiceHref(slug, invoice.id)} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-muted">
              <span className="min-w-0">
                <span className="font-medium text-text">{invoice.number}</span> <span className="text-text-muted">· {invoice.customer.displayName}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {invoice.isOverdue && (
                  <>
                    <StatusBadge machine="due" state="OVERDUE" label={t("start.overdueWord")} />
                    <span className="text-sm text-text-muted">{dueText(invoice, invoice.order?.location?.timeZone ?? zone, now)}</span>
                  </>
                )}
                <span className="font-medium tabular-nums text-text">{formatMoney(invoice.balance.amount, invoice.balance.currency)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardBlock>
  );
}
