import Link from "next/link";
import type { DashboardQuery } from "@/generated/graphql/staff";
import { ActivityFeed, type ActivityItem } from "@/ui/activity-feed";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { recordHref } from "./record-links";

type Entry = DashboardQuery["ownerDashboard"]["recentActivity"][number];

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/**
 * "Activity" of the dashboard (PILOT-F7.D10): the newest changes of status the person may read, with who and when.
 * `pages`: the subject types whose page the person may open; others are named without a link. `newLead` and
 * `newOrder`: where to create one, for the empty state, or null without the page.
 */
export function RecentActivity({
  entries,
  state = "ready",
  slug,
  zone,
  now,
  pages,
  newLead,
  newOrder,
  className,
}: {
  entries: Entry[];
  state?: DashboardBlockState;
  slug: string;
  zone: string;
  now: number;
  pages: Partial<Record<string, boolean>>;
  newLead: string | null;
  newOrder: string | null;
  className?: string;
}) {
  const items: ActivityItem[] = entries.map((entry) => ({
    id: entry.id,
    title: entry.title,
    meta: `${entry.actor.name} · ${formatMoment(entry.occurredAt, zone, undefined, now)}`,
    subject: { label: entry.subject.label, href: pages[entry.subject.type] ? recordHref(slug, entry.subject) : null },
  }));
  const actions =
    newLead || newOrder ? (
      <div className="flex flex-wrap gap-2">
        {newLead && (
          <Link href={newLead} className={LINK_BUTTON}>
            {t("start.newLead")}
          </Link>
        )}
        {newOrder && (
          <Link href={newOrder} className={LINK_BUTTON}>
            {t("start.newOrder")}
          </Link>
        )}
      </div>
    ) : undefined;
  return (
    <DashboardBlock title={t("start.activityTitle")} state={state} empty={items.length === 0 ? { text: t("start.nothingHappened"), action: actions } : null} className={className}>
      <div className="px-4 py-3">
        <ActivityFeed items={items} empty={t("start.nothingHappened")} />
      </div>
    </DashboardBlock>
  );
}
