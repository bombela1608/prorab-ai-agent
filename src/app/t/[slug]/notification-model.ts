import type { NotificationRowFragment } from "@/generated/graphql/staff";
import { formatAge } from "@/ui/format";
import { hasMessage, t } from "@/ui/messages";
import type { BellItem } from "@/ui/notification-bell";

// What the bell and the shell show from the notices of the person (PILOT-F9).

export type NotificationRow = NotificationRowFragment;

/** The lines of the list of the bell: the title, the kind of record and how long ago. */
export function bellItems(rows: readonly NotificationRow[], now: number = Date.now()): BellItem[] {
  return rows.map((row) => {
    const kindKey = `notifications.kinds.${row.subject?.type}`;
    const age = formatAge(row.createdAt, now);
    return {
      id: row.id,
      title: row.title,
      meta: row.subject && hasMessage(kindKey) ? t("notifications.meta", { kind: t(kindKey), age }) : age,
      unread: row.readAt === null,
    };
  });
}

/**
 * The unread notices of waiting conversations that were not there at the last look. Only conversation_waiting names a
 * conversation, so the type of the subject tells the topic. At the first look (`seen` null) none is new: the notices
 * before the page opened are in the bell already.
 */
export function newlyWaiting(seen: ReadonlySet<string> | null, unread: readonly NotificationRow[]): NotificationRow[] {
  if (!seen) return [];
  return unread.filter((row) => row.subject?.type === "CONVERSATION" && !seen.has(row.id));
}

/** The number that waits before the title of the tab, as `notifications.tabTitle` writes it: "(2) Inbox". */
const COUNT_PREFIX = /^\(\d+\) /;

/** The title of the tab with the number of waiting conversations, or without a number when none waits. */
export function titleWithWaiting(title: string, waiting: number): string {
  const base = title.replace(COUNT_PREFIX, "");
  return waiting > 0 ? t("notifications.tabTitle", { count: waiting, title: base }) : base;
}
