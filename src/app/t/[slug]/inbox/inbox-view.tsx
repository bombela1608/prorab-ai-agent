"use client";

import { MessagesSquare } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, type ReactNode } from "react";
import { InboxConversationUpdatedDocument, InboxListDocument, type InboxListQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { useConnection } from "@/ui/data/client";
import { useLive } from "@/ui/data/live";
import { EmptyState } from "@/ui/empty-state";
import { formatAge } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import { SplitView } from "@/ui/split-view";
import { Tabs } from "@/ui/tabs";
import { INBOX_KEYS } from "./conversation-view";
import { conversationHref, inboxHref, personOf, VIEWS, viewQuery, type InboxRow, type InboxViewName } from "./inbox-shared";

// The list of the inbox (PILOT-F2) beside the chosen conversation. A change of any conversation loads the list again.

export interface InboxViewProps {
  slug: string;
  view: InboxViewName;
  memberId: string;
  initial: InboxListQuery["conversations"];
  /** The number of conversations that wait for a person, for the tab. */
  waiting: number;
  selectedId: string | null;
  detail: ReactNode;
}

function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

export function InboxView({ slug, view, memberId, initial, waiting, selectedId, detail }: InboxViewProps) {
  const router = useRouter();
  const query = useMemo(() => viewQuery(view, memberId), [view, memberId]);
  const pick = useCallback((result: InboxListQuery) => result.conversations, []);
  const { nodes, hasNextPage, loadMore, loadingMore } = useConnection(InboxListDocument, initial, query, pick);

  const refresh = useCallback(() => router.refresh(), [router]);
  useLive(InboxConversationUpdatedDocument, useMemo(() => ({}), []), refresh, refresh);

  // J opens the next conversation of the list, when no field has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || event.key.toLowerCase() !== INBOX_KEYS.next) return;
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
        items={VIEWS.map((key) => ({ key, label: t(`inbox.views.${key}` as MessageKey), href: inboxHref(slug, key), count: key === "waiting" ? waiting : null }))}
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
                  {row.waitingSince ? t("inbox.waitingFor", { time: formatAge(row.waitingSince) }) : t(`inbox.status.${row.status}` as MessageKey, { name: row.assignee?.name ?? "" })}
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

  return <SplitView list={list} detail={detail} selected={selectedId !== null} />;
}
