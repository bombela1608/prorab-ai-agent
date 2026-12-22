import Link from "next/link";
import { BarList, shareOf, type BarRow } from "@/ui/charts/bar-list";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatMoney } from "@/ui/format";
import { KpiCard } from "@/ui/kpi-card";
import { t } from "@/ui/messages";
import { customerHref, customerImportHref, customersHref } from "./customers/customer-paths";
import { trendOf, type DashboardNumbersData } from "./dashboard-numbers";

// The block "Customers" of the first screen (PILOT-F7.D23, #548): the new customers of this month with the change against
// the same days of last month, and the five who paid the most in the last 90 days, each bar with its sum, opening the
// customer. Without payment.read only the number shows.

export type NewCustomers = NonNullable<DashboardNumbersData["newCustomers"]>;
export type TopCustomers = NonNullable<DashboardNumbersData["topCustomers"]>;

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/** One bar per top customer, most first, each with its sum as text and its share of the five. */
export function topCustomerRows(top: TopCustomers, slug: string): BarRow[] {
  const total = top.reduce((sum, row) => sum + Number(row.amount.amount), 0);
  return top.map((row) => ({
    key: row.customer.id,
    name: row.customer.displayName,
    value: Number(row.amount.amount),
    text: formatMoney(row.amount.amount, row.amount.currency),
    share: shareOf(Number(row.amount.amount), total),
    href: customerHref(slug, row.customer.id),
  }));
}

export interface CustomersBlockProps {
  slug: string;
  /** The new customers, or null when the numbers failed. */
  newCustomers: NewCustomers | null;
  /** The top customers, or null without payment.read. */
  topCustomers: TopCustomers | null;
  /** The numbers failed. */
  failed?: boolean;
  /** The person may import customers: the empty state offers it. */
  canImport: boolean;
  className?: string;
}

export function CustomersBlock({ slug, newCustomers, topCustomers, failed = false, canImport, className }: CustomersBlockProps) {
  const rows = topCustomers ? topCustomerRows(topCustomers, slug) : [];
  const nothing = newCustomers !== null && newCustomers.count === 0 && rows.length === 0;
  return (
    <DashboardBlock
      title={t("dashboard.customers.title")}
      href={customersHref(slug)}
      state={failed || !newCustomers ? "error" : "ready"}
      empty={
        nothing
          ? {
              text: t("dashboard.customers.empty"),
              action: canImport ? (
                <Link href={customerImportHref(slug)} className={LINK_BUTTON}>
                  {t("dashboard.customers.import")}
                </Link>
              ) : undefined,
            }
          : null
      }
      size="tall"
      className={className}
    >
      {newCustomers && (
        <div className="flex flex-col gap-4 p-4">
          <KpiCard label={t("dashboard.customers.newThisMonth")} value={String(newCustomers.count)} trend={trendOf(newCustomers.change)} />
          {topCustomers && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium text-text-muted">{t("dashboard.customers.top")}</h3>
              {rows.length > 0 ? (
                <BarList rows={rows} title={t("dashboard.customers.top")} nameHeader={t("dashboard.customers.customer")} valueHeader={t("dashboard.customers.paid")} shareHeader={t("start.share")} />
              ) : (
                <p className="text-sm text-text-muted">{t("dashboard.customers.noPayments")}</p>
              )}
            </div>
          )}
        </div>
      )}
    </DashboardBlock>
  );
}
