import Link from "next/link";
import { BarChart, type Bar } from "@/ui/charts/bar-chart";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatMoney, formatWeekday } from "@/ui/format";
import { t } from "@/ui/messages";
import { invoicesDueHref, invoicesHref, invoicesViewHref, newInvoiceHref } from "./invoices/invoice-paths";

// The block "Cash this week" of the start page (PILOT-F7.D17): one bar per day from Monday, each the open balance of the
// invoices due that day from `cashWeek` of ownerDashboard, today marked; a bar opens the invoices due that day. Under
// it the overdue sum, which opens the overdue invoices.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";
const LINK = "inline-flex min-h-control-touch items-center self-start text-sm font-medium text-brand underline hover:text-brand-hover lg:min-h-control";

export type CashDay = { date: string; amount: { amount: string; currency: string } };

/** One bar per day, today marked, each opening the invoices due that day at the chosen location (#433). */
export function cashBars(days: readonly CashDay[], today: string, slug: string, locationId: string | null = null): Bar[] {
  return days.map((day) => ({
    key: day.date,
    label: formatWeekday(day.date),
    name: formatWeekday(day.date, "long"),
    value: Number(day.amount.amount),
    text: formatMoney(day.amount.amount, day.amount.currency),
    current: day.date === today,
    href: invoicesDueHref(slug, day.date, locationId),
  }));
}

/**
 * The cash expected this week in a block of the dashboard, or the next step when nothing is due. `days` null means the
 * numbers failed. "Create invoice" shows only to a person who may create one (`canCreate`).
 */
export function CashThisWeek({
  days,
  overdue,
  today,
  slug,
  locationId = null,
  canCreate,
  className,
}: {
  days: readonly CashDay[] | null;
  overdue: { amount: string; currency: string } | null;
  today: string;
  slug: string;
  /** The location chosen on the dashboard, which the lists keep (#433). */
  locationId?: string | null;
  canCreate: boolean;
  className?: string;
}) {
  const bars = days ? cashBars(days, today, slug, locationId) : null;
  const late = overdue && BigInt(overdue.amount) > BigInt(0) ? overdue : null;
  return (
    <DashboardBlock
      title={t("start.cashWeek")}
      href={invoicesHref(slug)}
      state={days ? "ready" : "error"}
      empty={
        bars && bars.every((bar) => bar.value === 0) && !late
          ? {
              text: t("start.nothingDue"),
              action: canCreate ? (
                <Link href={newInvoiceHref(slug)} className={BUTTON}>
                  {t("start.createInvoice")}
                </Link>
              ) : undefined,
            }
          : null
      }
      size="tall"
      className={className}
    >
      {bars && (
        <div className="flex flex-col gap-2 p-4">
          <BarChart bars={bars} title={t("start.cashWeek")} currentLabel={t("start.today")} nameHeader={t("start.day")} valueHeader={t("start.amountDue")} />
          {late && (
            <Link href={invoicesViewHref(slug, "overdue", locationId)} className={LINK}>
              {t("start.overdueSum", { amount: formatMoney(late.amount, late.currency) })}
            </Link>
          )}
        </div>
      )}
    </DashboardBlock>
  );
}
