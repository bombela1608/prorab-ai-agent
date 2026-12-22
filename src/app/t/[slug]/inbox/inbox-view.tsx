"use client";

import { MessagesSquare } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useClient } from "urql";
import { InboxConversationUpdatedDocument, InboxListDocument, InboxWaitingCountDocument, type InboxConversationUpdatedSubscription, type InboxListQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { useConnection } from "@/ui/data/client";
import { useLive } from "@/ui/data/live";
import { useMenuCount, useSetMenuCount } from "@/ui/data/menu-counts";
import { EmptyState } from "@/ui/empty-state";
import { askAgainWhileOut } from "@/ui/data/ask-again";
import { formatAge } from "@/ui/format";
import { INBOX_MENU_KEY } from "@/ui/menu";
import { t, type MessageKey } from "@/ui/messages";
import { SplitView } from "@/ui/split-view";
import { Tabs } from "@/ui/tabs";
import { LiveRowsProvider } from "./inbox-live";
import { conversationHref, INBOX_KEYS, inboxHref, inboxKeyActs, liveListChange, personOf, VIEWS, viewQuery, type InboxRow, type InboxViewName } from "./inbox-shared";

// The list of the inbox (PILOT-F2) beside the chosen conversation. A live change of a conversation updates its row in
// place and is shared with the open conversation; only a lost connection loads the page again (#164). The number of
// waiting conversations is the one of the menu, which the layout loads with the page: the page does not count again (#109).

export interface InboxViewProps {
  slug: string;
  view: InboxViewName;
  memberId: string;
  initial: InboxListQuery["conversations"];
  selectedId: string | null;
  detail: ReactNode;
  /**
   * The time the page was made on the server. Ages count from it, so the first render in the browser shows the same
   * text: a minute that turned between the two failed the hydration, and the page lost a click made meanwhile.
   */
  now: number;
}

export function InboxView({ slug, view, memberId, initial, selectedId, detail, now }: InboxViewProps) {
  const router = useRouter();
  const query = useMemo(() => viewQuery(view, memberId), [view, memberId]);
  const pick = useCallback((result: InboxListQuery) => result.conversations, []);
  const { nodes, hasNextPage, loadMore, loadingMore, upsert } = useConnection(InboxListDocument, initial, query, pick);
  const client = useClient();
  const [live, setLive] = useState<ReadonlyMap<string, InboxRow>>(new Map());
  // The number for the tab, shared with the menu and the title of the tab (#164).
  const waitingNow = useMenuCount(INBOX_MENU_KEY) ?? 0;
  const setMenuCount = useSetMenuCount();
  const shown = useRef(nodes);
  useEffect(() => {
    shown.current = nodes;
  }, [nodes]);

  // The count from the server after a status changed. A change while a count is out asks again when it is back: the
  // client joins a second request to the first, whose answer is from before the change (e2e/inbox.spec.ts, CI run
  // 50980571374, kept 5 waiting after a resolve).
  const recount = useMemo(
    () =>
      askAgainWhileOut(
        () => client.query(InboxWaitingCountDocument, {}, { requestPolicy: "network-only" }).toPromise(),
        (result) => {
          const total = result.data?.conversations.totalCount;
          if (typeof total === "number") setMenuCount(INBOX_MENU_KEY, total);
        },
      ),
    [client, setMenuCount],
  );

  // A newer version of a conversation, live or from a change on this page: its row, and the count if a status changed.
  const share = useCallback(
    (incoming: InboxRow) => {
      setLive((current) => {
        const had = current.get(incoming.id);
        if (had && had.version >= incoming.version) return current;
        return new Map(current).set(incoming.id, incoming);
      });
      const change = liveListChange(shown.current, incoming, view, memberId);
      if (change.kind === "upsert") upsert(incoming);
      if (change.countChanged) recount();
    },
    [view, memberId, upsert, recount],
  );
  const onChange = useCallback((data: InboxConversationUpdatedSubscription) => share(data.conversationUpdated), [share]);
  const refresh = useCallback(() => router.refresh(), [router]);
  useLive(InboxConversationUpdatedDocument, useMemo(() => ({}), []), onChange, refresh);

  const shared = useMemo(() => ({ rows: live, share }), [live, share]);

  // J opens the next conversation of the list, when no field has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!inboxKeyActs(event) || event.key.toLowerCase() !== INBOX_KEYS.next) return;
      const index = nodes.findIndex((row) => row.id === selectedId);
      const next = nodes[index + 1] ?? nodes[0];
      if (!next || next.id === selectedId) return;
      event.preventDefault();
      router.push(conversationHref(slug, next.id, view));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nodes, selectedId, router, slug, view]);

  const list = (
    <div>
      <Tabs
        label={t("inbox.viewsLabel")}
        value={view}
        items={VIEWS.map((key) => ({ key, label: t(`inbox.views.${key}` as MessageKey), href: inboxHref(slug, key), count: key === "waiting" ? waitingNow : null }))}
      />
      {nodes.length === 0 ? (
        <EmptyState icon={<MessagesSquare size={32} />} title={t(`inbox.empty.${view}` as MessageKey)} />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {nodes.map((row: InboxRow) => (
            <li key={row.id}>
              <Link
                href={conversationHref(slug, row.id, view)}
                aria-current={row.id === selectedId ? "page" : undefined}
                className={cn("block p-3 hover:bg-surface-muted", row.id === selectedId && "bg-brand-soft")}
              >
                <span className="block font-semibold">{personOf(row, t("inbox.visitor"))}</span>
                <span className="block truncate text-sm text-text-muted">{row.summary ?? row.intent ?? t(`inbox.status.${row.status}` as MessageKey, { name: row.assignee?.name ?? "" })}</span>
                <span className="block text-sm text-text-muted">
                  {t(`inbox.channel.${row.channel.kind}` as MessageKey)} ·{" "}
                  {row.waitingSince ? t("inbox.waitingFor", { time: formatAge(row.waitingSince, now) }) : t(`inbox.status.${row.status}` as MessageKey, { name: row.assignee?.name ?? "" })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div className="mt-3 text-center">
          <Button onClick={() => void loadMore()} pending={loadingMore}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <LiveRowsProvider value={shared}>
      <SplitView list={list} detail={detail} selected={selectedId !== null} />
    </LiveRowsProvider>
  );
}
