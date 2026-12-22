import Link from "next/link";
import type { SalesOrderStatus } from "@/generated/graphql/staff";
import { BarList, shareOf, type BarRow } from "@/ui/charts/bar-list";
import { DashboardBlock } from "@/ui/dashboard-block";
import { t } from "@/ui/messages";
import type { DashboardNumbersData } from "./dashboard-numbers";
import { newOrderHref, ordersHref, statusListHref } from "./orders/order-paths";

// The block "Orders" of the start page (PILOT-F7.D24): one bar per status in the order of the work, completed ones of
// this week, each the count of the orders list of that status, with its share; a bar opens that list. Orders on hold
// longer than "Needs attention" allows say "Waiting".

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

type Bars = NonNullable<DashboardNumbersData["orderStatuses"]>;

const orders = (count: number) => (count === 1 ? t("start.ordersOne") : t("start.ordersMany", { count: String(count) }));

/** One row per status, in the order of the work, each opening the orders list of its status at the chosen location (#433). */
export function orderRows(bars: Bars, slug: string, locationId: string | null = null): BarRow[] {
  const total = bars.reduce((sum, row) => sum + row.count, 0);
  return bars.map((row) => ({
    key: row.status,
    name: row.status === "COMPLETED" ? t("start.completedThisWeek") : t(`status.salesOrder.${row.status}` as never),
    value: row.count,
    text: row.waiting > 0 ? t("start.ordersWaiting", { orders: orders(row.count), count: String(row.waiting) }) : orders(row.count),
    share: shareOf(row.count, total),
    href: statusListHref(slug, row.status as SalesOrderStatus, row.completedFrom && row.completedTo ? { from: row.completedFrom, to: row.completedTo } : null, locationId),
  }));
}

/**
 * Orders by status in a block of the dashboard, or the first step when there is no order. `bars` null means the numbers
 * failed; the page shows the block only with order.read.
 */
export function OrdersByStatus({ bars, slug, locationId = null, className }: { bars: Bars | null; slug: string; locationId?: string | null; className?: string }) {
  const rows = bars ? orderRows(bars, slug, locationId) : null;
  return (
    <DashboardBlock
      title={t("start.ordersByStatus")}
      href={ordersHref(slug)}
      state={rows ? "ready" : "error"}
      empty={
        rows && rows.every((row) => row.value === 0)
          ? {
              text: t("start.noOrders"),
              action: (
                <Link href={newOrderHref(slug) ?? ordersHref(slug)} className={BUTTON}>
                  {t("start.newOrder")}
                </Link>
              ),
            }
          : null
      }
      className={className}
    >
      {rows && (
        <div className="p-4">
          <BarList rows={rows} title={t("start.ordersByStatus")} nameHeader={t("start.status")} valueHeader={t("start.orders")} shareHeader={t("start.share")} />
        </div>
      )}
    </DashboardBlock>
  );
}
