import Link from "next/link";
import { Banknote, CalendarDays, ClipboardList, FileText, MessagesSquare } from "lucide-react";
import { RowIcon } from "@/ui/row-icon";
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

/** The icon of an entry, by the kind of its record. Decoration: the label says what it is. */
function iconOf(type: Entry["subject"]["type"]) {
  switch (type) {
    case "CONVERSATION":
      return <MessagesSquare size={18} />;
    case "SALES_ORDER":
      return <ClipboardList size={18} />;
    case "INVOICE":
      return <FileText size={18} />;
    case "APPOINTMENT":
      return <CalendarDays size={18} />;
    default:
      return <Banknote size={18} />;
  }
}

/** The entries of "Needs attention" (PILOT-F7): at most 10 records that wait, the longest waiting first. Its block gives the title. */
export function AttentionList({ entries, slug, zone }: { entries: Entry[]; slug: string; zone: string }) {
  return (
    <ul className="divide-y divide-border">
      {entries.map((entry) => (
        <li key={`${entry.reason}:${entry.subject.id}`}>
          <Link href={hrefOf(slug, entry.subject)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-muted">
            <RowIcon tone="warning">{iconOf(entry.subject.type)}</RowIcon>
            <span className="flex min-w-0 flex-col gap-1">
            <span>
              <span className="font-medium text-text">{entry.subject.label}</span> <span className="text-text-muted">· {t(`start.reason.${entry.reason}`)}</span>
            </span>
            <span className="text-sm text-text-muted">{t("start.since", { moment: formatMoment(entry.since, zone) })}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
