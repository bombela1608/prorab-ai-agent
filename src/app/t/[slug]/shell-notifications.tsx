"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "urql";
import { InboxWaitingCountDocument, NotificationReadDocument, NotificationsDocument } from "@/generated/graphql/staff";
import { newKey, useRunChange } from "@/ui/data/client";
import { useMenuCount, useSetMenuCount } from "@/ui/data/menu-counts";
import { useShell } from "@/ui/data/shell";
import { playWaitingSound, waitingSoundOn } from "@/ui/data/waiting-sound";
import { t } from "@/ui/messages";
import { INBOX_MENU_KEY } from "@/ui/menu";
import { NotificationBell } from "@/ui/notification-bell";
import { useToast } from "@/ui/toast";
import { inboxHref } from "./inbox/inbox-shared";
import { notificationSettingsHref } from "./me/notifications/notification-paths";
import { bellItems, newlyWaiting, titleWithWaiting, type NotificationRow } from "./notification-model";
import { recordHref } from "./record-links";

/**
 * How often the bell asks for unread notices, in ms, while the tab is shown. `notificationReceived` is not built yet
 * (PILOT-B10), so the bell asks instead of listening; a new notice shows within this time, or at once when the tab
 * comes back to the front.
 */
export const NOTIFICATIONS_POLL_MS = 30_000;
/** Unread notices counted: the largest page. More show as "100+". */
const UNREAD_PAGE = 100;
/** Notices in the list of the bell, and loaded by each "Show more". */
const BELL_PAGE = 10;

interface List {
  rows: NotificationRow[];
  hasMore: boolean;
  after: string | null;
}

/**
 * The bell of the top bar, the message and sound for a conversation that starts to wait, and the number of waiting
 * conversations in the title of the tab (PILOT-F9).
 * Cost: one `notifications` per NOTIFICATIONS_POLL_MS while the tab is shown, plus one `InboxWaitingCount` for members
 * who answer customers; one `notifications` page when the list opens.
 */
export function ShellNotifications({ waiting: firstWaiting, answersCustomers }: { waiting: number; answersCustomers: boolean }) {
  const client = useClient();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const toast = useToast();
  const runChange = useRunChange();
  const { slug } = useShell();
  const [unread, setUnread] = useState({ count: 0, more: false });
  // Shared with the menu and the inbox, so the three show one number (#164).
  const waiting = useMenuCount(INBOX_MENU_KEY) ?? firstWaiting;
  const setMenuCount = useSetMenuCount();
  const [list, setList] = useState<List | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const onInbox = pathname.startsWith(inboxHref(slug));

  const open = useCallback(
    async (row: NotificationRow) => {
      const href = row.subject ? recordHref(slug, row.subject) : null;
      if (href) router.push(href);
      if (row.readAt === null) {
        setUnread((current) => ({ ...current, count: Math.max(0, current.count - 1) }));
        setList((current) => current && { ...current, rows: current.rows.map((entry) => (entry.id === row.id ? { ...entry, readAt: new Date().toISOString() } : entry)) });
        await runChange(NotificationReadDocument, { id: row.id, version: row.version }, "notificationRead", newKey());
      }
    },
    [router, runChange, slug],
  );

  // A ref, so the poll that runs every NOTIFICATIONS_POLL_MS sees the page that is shown now.
  const latest = useRef({ open, onInbox, toast });
  useEffect(() => {
    latest.current = { open, onInbox, toast };
  }, [open, onInbox, toast]);

  const poll = useCallback(async () => {
    const [notices, count] = await Promise.all([
      client.query(NotificationsDocument, { unreadOnly: true, first: UNREAD_PAGE }, { requestPolicy: "network-only" }).toPromise(),
      answersCustomers ? client.query(InboxWaitingCountDocument, {}, { requestPolicy: "network-only" }).toPromise() : null,
    ]);
    if (count?.data) setMenuCount(INBOX_MENU_KEY, count.data.conversations.totalCount ?? 0);
    // A failed look keeps what the bell showed; the next one tries again.
    if (!notices.data) return;
    const rows = notices.data.notifications.nodes;
    setUnread({ count: rows.length, more: notices.data.notifications.pageInfo.hasNextPage });
    const fresh = newlyWaiting(seen.current, rows);
    seen.current = new Set(rows.map((row) => row.id));
    // The inbox shows the waiting conversations itself.
    if (fresh.length === 0 || latest.current.onInbox) return;
    for (const row of fresh) latest.current.toast({ tone: "info", message: row.title, action: { label: t("notifications.open"), run: () => void latest.current.open(row) } });
    if (waitingSoundOn()) playWaitingSound();
  }, [answersCustomers, client, setMenuCount]);

  useEffect(() => {
    const now = () => {
      if (document.visibilityState === "visible") void poll();
    };
    now();
    const timer = window.setInterval(now, NOTIFICATIONS_POLL_MS);
    document.addEventListener("visibilitychange", now);
    window.addEventListener("focus", now);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("focus", now);
    };
  }, [poll]);

  // Next sets the title on each page; the number is put before it again.
  useEffect(() => {
    if (!answersCustomers) return;
    const apply = () => {
      const next = titleWithWaiting(document.title, waiting);
      if (document.title !== next) document.title = next;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = titleWithWaiting(document.title, 0);
    };
  }, [answersCustomers, waiting]);

  const load = useCallback(
    async (after: string | null) => {
      const result = await client.query(NotificationsDocument, { first: BELL_PAGE, after }, { requestPolicy: "network-only" }).toPromise();
      if (!result.data) return setFailed(true);
      const page = result.data.notifications;
      setFailed(false);
      setList((current) => ({ rows: [...(after && current ? current.rows : []), ...page.nodes], hasMore: page.pageInfo.hasNextPage, after: page.pageInfo.endCursor }));
    },
    [client],
  );

  const rows = list?.rows ?? [];
  return (
    <NotificationBell
      unread={unread.count}
      unreadMore={unread.more}
      items={list ? bellItems(rows) : null}
      failed={failed}
      hasMore={list?.hasMore ?? false}
      loadingMore={loadingMore}
      onOpenChange={(opened) => {
        if (opened) void load(null);
      }}
      onLoadMore={async () => {
        setLoadingMore(true);
        await load(list?.after ?? null);
        setLoadingMore(false);
      }}
      onRetry={() => void load(null)}
      onChoose={(item) => {
        const row = rows.find((entry) => entry.id === item.id);
        if (row) void open(row);
      }}
      settingsHref={notificationSettingsHref(slug)}
    />
  );
}
