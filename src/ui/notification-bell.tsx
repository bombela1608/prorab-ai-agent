"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { Bell } from "lucide-react";
import Link from "next/link";
import { cn } from "./cn";
import { t } from "./messages";

/** One notice in the list of the bell. */
export interface BellItem {
  id: string;
  title: string;
  /** The kind of record and how long ago, such as "Conversation · 2 min". */
  meta: string;
  unread: boolean;
}

export interface NotificationBellProps {
  /** Unread notices. */
  unread: number;
  /** More unread notices than `unread` exist, so the count shows "+". */
  unreadMore?: boolean;
  /** The list, or null while it loads. */
  items: BellItem[] | null;
  failed?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  /** Called when the list opens, so it can load. */
  onOpenChange?: (open: boolean) => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  /** Opens a notice: marks it as read and leads to its record. */
  onChoose: (item: BellItem) => void;
  settingsHref: string;
  /** Open at the start, for stories. */
  defaultOpen?: boolean;
}

const CONTENT = "z-50 flex max-h-[min(32rem,80vh)] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-y-auto rounded-control border border-border bg-surface p-1 shadow-overlay";
const ITEM = "flex cursor-pointer flex-col rounded-control px-3 py-2 text-base text-text outline-none data-[highlighted]:bg-surface-muted";

/**
 * The bell of the top bar: the number of unread notices, and the newest of them in a list. Opening one marks it as read
 * and leads to its record. See docs/ui/screens.md (Notifications in the top bar) and PILOT-F9.
 */
export function NotificationBell({ unread, unreadMore = false, items, failed = false, hasMore = false, loadingMore = false, onOpenChange, onLoadMore, onRetry, onChoose, settingsHref, defaultOpen }: NotificationBellProps) {
  const count = `${unread}${unreadMore ? "+" : ""}`;
  // Not modal: a modal menu hides the top bar from screen readers while its own button keeps the focus (axe:
  // aria-hidden-focus), and the list is a short look, not a task.
  return (
    <Menu.Root defaultOpen={defaultOpen} onOpenChange={onOpenChange} modal={false}>
      <Menu.Trigger
        className="relative flex min-h-control-touch lg:min-h-control min-w-control-touch lg:min-w-control items-center justify-center rounded-control px-2 text-text hover:bg-surface-muted"
        aria-label={unread > 0 ? t("notifications.bellUnread", { count }) : t("notifications.bell")}
      >
        <Bell aria-hidden size={20} />
        {unread > 0 && (
          <span aria-hidden className="absolute top-0.5 right-0.5 min-w-5 rounded-full bg-danger px-1 text-center text-xs leading-5 font-semibold text-on-brand">
            {count}
          </span>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} className={CONTENT}>
          <Menu.Label className="px-3 py-2 font-semibold text-text">{t("notifications.bell")}</Menu.Label>
          {failed ? (
            <>
              <p className="px-3 py-2 text-base text-danger">{t("notifications.failed")}</p>
              {onRetry && (
                <Menu.Item className={cn(ITEM, "font-medium text-brand")} onSelect={(event) => (event.preventDefault(), onRetry())}>
                  {t("common.tryAgain")}
                </Menu.Item>
              )}
            </>
          ) : items === null ? (
            <p className="px-3 py-2 text-base text-text-muted">{t("common.loading")}</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-2 text-base text-text-muted">{t("notifications.empty")}</p>
          ) : (
            items.map((item) => (
              <Menu.Item key={item.id} className={ITEM} onSelect={() => onChoose(item)}>
                <span className={cn(item.unread && "font-semibold")}>
                  {item.title}
                  {item.unread && <span className="font-normal text-brand"> · {t("notifications.new")}</span>}
                </span>
                <span className="text-sm text-text-muted">{item.meta}</span>
              </Menu.Item>
            ))
          )}
          {hasMore && onLoadMore && !failed && (
            <Menu.Item className={cn(ITEM, "font-medium text-brand")} disabled={loadingMore} onSelect={(event) => (event.preventDefault(), onLoadMore())}>
              {loadingMore ? t("common.loading") : t("notifications.showMore")}
            </Menu.Item>
          )}
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Item asChild className={cn(ITEM, "font-medium")}>
            <Link href={settingsHref}>{t("notifications.settings")}</Link>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
