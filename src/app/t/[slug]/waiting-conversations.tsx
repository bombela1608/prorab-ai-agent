"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useClient } from "urql";
import { InboxListDocument, type InboxListQuery } from "@/generated/graphql/staff";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { useMenuCount } from "@/ui/data/menu-counts";
import { formatAge } from "@/ui/format";
import { INBOX_MENU_KEY } from "@/ui/menu";
import { t } from "@/ui/messages";
import { conversationHref, inboxHref, personOf, viewQuery } from "./inbox/inbox-shared";

// The block "Waiting for you" of the first screen (PILOT-F7, #491): the conversations that wait for a person, the
// longest waiting first, from the list of the Waiting view of the inbox, which "Open inbox" opens.

/** Conversations the block shows. The others are in the inbox. */
export const WAITING_MAX = 5;

export type WaitingList = Pick<InboxListQuery["conversations"], "nodes" | "totalCount">;

/** The variables of the Waiting view of the inbox, so the block and its count are those of that list. */
const WAITING_QUERY = viewQuery("waiting", "");

export interface WaitingConversationsListProps {
  slug: string;
  list: WaitingList | null;
  state?: DashboardBlockState;
  /** The time the list was loaded, so how long each one waits reads the same on server and browser. */
  now: number;
  className?: string;
}

/** The block with its conversations; each row opens its conversation. */
export function WaitingConversationsList({ slug, list, state = list ? "ready" : "error", now, className }: WaitingConversationsListProps) {
  const rows = (list?.nodes ?? []).slice(0, WAITING_MAX);
  const total = list?.totalCount ?? rows.length;
  return (
    <DashboardBlock
      title={t("dashboard.waiting")}
      href={inboxHref(slug)}
      linkLabel={t("dashboard.openInbox")}
      badge={
        state === "ready" && total > 0 ? (
          <span className="rounded-full border border-warning bg-warning-soft px-2 py-0.5 text-sm font-medium text-warning">{t("dashboard.waitingCount", { count: total })}</span>
        ) : undefined
      }
      state={state}
      empty={rows.length === 0 ? { text: t("dashboard.noOneWaiting") } : null}
      size="tall"
      className={className}
    >
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id}>
            <Link href={conversationHref(slug, row.id)} className="flex min-h-control-touch flex-col gap-0.5 px-4 py-3 hover:bg-surface-muted">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate font-medium text-text">{personOf(row, t("inbox.visitor"))}</span>
                {row.waitingSince && <span className="shrink-0 text-sm text-text-muted">{t("inbox.waitingFor", { time: formatAge(row.waitingSince, now) })}</span>}
              </span>
              {(row.summary ?? row.intent) && <span className="truncate text-sm text-text-muted">{row.summary ?? row.intent}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </DashboardBlock>
  );
}

/**
 * The block, live: when the count of waiting conversations that the bell shares changes, it loads its list again.
 * Cost: one `InboxList` (first 50) each time that count changes, at most once per poll of the bell.
 */
export function WaitingConversations({ initial, now, ...props }: Omit<WaitingConversationsListProps, "list" | "state"> & { initial: WaitingList | null }) {
  const client = useClient();
  const count = useMenuCount(INBOX_MENU_KEY);
  const [loaded, setLoaded] = useState({ list: initial, at: now });
  // A new load of the page (D26, router.refresh) brings a newer list: it replaces the one shown.
  const [given, setGiven] = useState(initial);
  if (given !== initial) {
    setGiven(initial);
    setLoaded({ list: initial, at: now });
  }
  // The count the page was loaded with: only a change after that loads again.
  const known = useRef(initial?.totalCount ?? count);
  useEffect(() => {
    if (count === undefined || count === known.current) return;
    known.current = count;
    let current = true;
    void client
      .query(InboxListDocument, { ...WAITING_QUERY }, { requestPolicy: "network-only" })
      .toPromise()
      .then((result) => {
        // A failed load keeps what the block showed; the next change tries again.
        if (current && result.data) setLoaded({ list: result.data.conversations, at: Date.now() });
      });
    return () => {
      current = false;
    };
  }, [client, count]);
  return <WaitingConversationsList {...props} list={loaded.list} now={loaded.at} />;
}
