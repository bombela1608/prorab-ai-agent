import Link from "next/link";
import type { DashboardQuery } from "@/generated/graphql/staff";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { calendarPath } from "./calendar/calendar-paths";
import { conversationHref } from "./inbox/inbox-shared";
import { invoiceHref } from "./invoices/invoice-paths";
import { orderHref } from "./orders/order-paths";

type Entry = DashboardQuery["ownerDashboard"]["attention"][number];

/** Where an entry leads: the record itself, or the list that shows it. */
function hrefOf(slug: string, subject: Entry["subject"]): string {
  switch (subject.type) {
    case "CONVERSATION":
      return conversationHref(slug, subject.id);
    case "SALES_ORDER":
      return orderHref(slug, subject.id);
    case "INVOICE":
      return invoiceHref(slug, subject.id);
    case "APPOINTMENT":
      return calendarPath(slug);
    default:
      return `/t/${encodeURIComponent(slug)}/payments`;
  }
}

/** "Needs attention" of the dashboard (PILOT-F7): at most 10 records that wait, the longest waiting first. */
export function AttentionList({ entries, slug, zone }: { entries: Entry[]; slug: string; zone: string }) {
  return (
    <section aria-labelledby="attention-title" className="mb-6">
      <h2 id="attention-title" className="mb-2 text-sm font-medium text-text-muted">
        {t("start.attention")}
      </h2>
      {entries.length === 0 ? (
        <p className="text-text-muted">{t("start.nothingWaits")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {entries.map((entry) => (
            <li key={`${entry.reason}:${entry.subject.id}`}>
              <Link href={hrefOf(slug, entry.subject)} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-muted">
                <span>
                  <span className="font-medium text-text">{entry.subject.label}</span> <span className="text-text-muted">· {t(`start.reason.${entry.reason}`)}</span>
                </span>
                <span className="text-sm text-text-muted">{t("start.since", { moment: formatMoment(entry.since, zone) })}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
