import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "./button";
import { t } from "./messages";

export interface ActivityItem {
  id: string;
  title: ReactNode;
  /** Who and when, such as "Ben Carter · Dec 17, 09:50". */
  meta: string;
  /** The record the entry is about, such as a lead or an order, with a link if there is a page for it. */
  subject?: { label: string; href: string | null } | null;
}

/** The history of a record, newest first, with a way to load older entries. See docs/ui/components.md#activityfeed. */
export function ActivityFeed({ items, empty, hasOlder = false, loadingOlder = false, onLoadOlder }: { items: ActivityItem[]; empty: string; hasOlder?: boolean; loadingOlder?: boolean; onLoadOlder?: () => void }) {
  if (items.length === 0) return <p className="text-text-muted">{empty}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3 border-l-2 border-border pl-4">
        {items.map((item) => (
          <li key={item.id}>
            <p className="font-medium whitespace-pre-line">{item.title}</p>
            <p className="text-sm text-text-muted">
              {item.subject &&
                (item.subject.href ? (
                  <Link href={item.subject.href} className="text-brand underline">
                    {item.subject.label}
                  </Link>
                ) : (
                  item.subject.label
                ))}
              {item.subject && " · "}
              {item.meta}
            </p>
          </li>
        ))}
      </ol>
      {hasOlder && onLoadOlder && (
        <div>
          <Button tone="quiet" pending={loadingOlder} onClick={onLoadOlder}>
            {t("common.loadOlder")}
          </Button>
        </div>
      )}
    </div>
  );
}
