"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  DashboardConversationChangedDocument,
  DashboardNoticeReceivedDocument,
  DashboardVisitChangedDocument,
} from "@/generated/graphql/staff";
import { cn } from "@/ui/cn";
import { useLive } from "@/ui/data/live";
import { formatClock } from "@/ui/format";
import { t } from "@/ui/messages";
import type { LiveFeeds } from "./dashboard-live-model";

// The live blocks of the first screen (PILOT-F7.D26). Waiting and Needs attention follow conversationUpdated, Today
// follows scheduleChanged, and My tasks follows notificationReceived (a task given to the person sends a notice). An
// event loads the blocks again with router.refresh: each block reads its own list again, the page keeps its place, and
// what is shown stays until the new data is there, so nothing jumps. A lost connection keeps the data and says
// "Not live"; when it is back the page loads what was missed.

/** How long the page waits for more events before it loads, in ms: a burst of changes gives one load, well under 2 s. */
export const LIVE_BATCH_MS = 300;

const BUTTON =
  "inline-flex shrink-0 min-h-control-touch lg:min-h-control items-center gap-2 rounded-control border border-border-input bg-surface px-3 text-sm font-medium text-text hover:bg-surface-muted disabled:opacity-60";

/** The words of the header: when the blocks were loaded, "Not live" while the connection is lost, and Refresh. */
export function DashboardLiveStatus({
  updatedAt,
  zone,
  live,
  pending,
  onRefresh,
  className,
}: {
  updatedAt: string;
  zone: string;
  live: boolean;
  pending: boolean;
  onRefresh: () => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={t("dashboard.live.label")} className={cn("flex min-w-0 flex-wrap items-center gap-3", className)}>
      <p role="status" className="text-sm text-text-muted tabular-nums">
        {!live && <span className="mr-2 font-medium text-text">{t("dashboard.live.notLive")}</span>}
        {t("dashboard.live.updated", { time: formatClock(updatedAt, zone) })}
      </p>
      <button type="button" onClick={onRefresh} disabled={pending} aria-busy={pending || undefined} className={BUTTON}>
        <RefreshCw aria-hidden className={cn("size-4", pending && "motion-safe:animate-spin")} />
        {t("dashboard.live.refresh")}
      </button>
    </div>
  );
}

/** The header part, live. `updatedAt` is the time the server rendered the blocks; a new load brings a new one. */
export function DashboardLive({ updatedAt, zone, feeds, locationId }: { updatedAt: string; zone: string; feeds: LiveFeeds; locationId: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [lost, setLost] = useState<ReadonlySet<keyof LiveFeeds>>(new Set());
  const timer = useRef<number | undefined>(undefined);
  const load = useCallback(() => {
    window.clearTimeout(timer.current);
    startTransition(() => router.refresh());
  }, [router]);
  const soon = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(load, LIVE_BATCH_MS);
  }, [load]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const mark = useCallback((feed: keyof LiveFeeds, isLost: boolean) => {
    setLost((current) => {
      if (current.has(feed) === isLost) return current;
      const next = new Set(current);
      if (isLost) next.add(feed);
      else next.delete(feed);
      return next;
    });
  }, []);
  return (
    <>
      {feeds.conversations && <Feed feed="conversations" operation={DashboardConversationChangedDocument} variables={NO_VARIABLES} onChange={soon} onState={mark} />}
      {feeds.visits && <Feed feed="visits" operation={DashboardVisitChangedDocument} variables={{ locationId }} onChange={soon} onState={mark} />}
      {feeds.notices && <Feed feed="notices" operation={DashboardNoticeReceivedDocument} variables={NO_VARIABLES} onChange={soon} onState={mark} />}
      <DashboardLiveStatus updatedAt={updatedAt} zone={zone} live={lost.size === 0} pending={pending} onRefresh={load} />
    </>
  );
}

const NO_VARIABLES = {};

/** One subscription: a message or a return after a loss loads the blocks; a loss is marked. */
function Feed<Data, Variables extends Record<string, unknown>>({
  feed,
  operation,
  variables,
  onChange,
  onState,
}: {
  feed: keyof LiveFeeds;
  operation: Parameters<typeof useLive<Data, Variables>>[0];
  variables: Variables;
  onChange: () => void;
  onState: (feed: keyof LiveFeeds, lost: boolean) => void;
}) {
  const back = useCallback(() => {
    onState(feed, false);
    onChange();
  }, [feed, onChange, onState]);
  const gone = useCallback(() => onState(feed, true), [feed, onState]);
  useLive(operation, variables, onChange, back, gone);
  return null;
}
