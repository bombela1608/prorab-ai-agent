"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { cn } from "./cn";
import { ErrorState } from "./error-state";
import { t } from "./messages";
import { Skeleton } from "./skeleton";

export type DashboardBlockState = "ready" | "loading" | "error";
export type DashboardBlockSize = "short" | "tall";

export interface DashboardBlockProps {
  title: string;
  /** The list that the block shows a part of. Without it there is no link. */
  href?: string;
  /** The text of the link, when "See all" does not fit, such as "Open calendar". */
  linkLabel?: string;
  /** A short count next to the title, such as the number of late tasks. */
  badge?: ReactNode;
  state?: DashboardBlockState;
  /** Shown instead of the content when there is nothing: what it means and the next step. */
  empty?: { text: string; action?: ReactNode } | null;
  /** False when the person may not open the list of the block: then nothing is shown. */
  allowed?: boolean;
  /** Tries the load again. Without it, the page is loaded again. */
  onRetry?: () => void;
  /** The reference number of a failed load. */
  reference?: string | null;
  /** The least height of the content, the same in every state, so the page does not jump when it loads. */
  size?: DashboardBlockSize;
  className?: string;
  children?: ReactNode;
}

/** Loads the page again: a server component that failed has no other way to try again. */
const reloadPage = () => window.location.reload();

/** The least height of the content of each size: two rows of a list, or a short chart and its table. */
const BODY: Record<DashboardBlockSize, string> = { short: "min-h-32", tall: "min-h-64" };
/** Rows of the skeleton of each size. */
const SKELETON_ROWS: Record<DashboardBlockSize, number> = { short: 2, tall: 5 };

/**
 * One block of the dashboard: a title, the link to its list, and its content, empty state, loading skeleton or error.
 * See docs/ui/components.md#dashboardblock.
 */
export function DashboardBlock({ title, href, linkLabel, badge, state = "ready", empty, allowed = true, onRetry, reference, size = "short", className, children }: DashboardBlockProps) {
  const id = useId();
  if (!allowed) return null;
  return (
    <section aria-labelledby={id} aria-busy={state === "loading" || undefined} className={cn("flex flex-col rounded-card border border-border bg-surface shadow-card", className)}>
      <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 id={id} className="flex items-center gap-2 text-lg font-bold tracking-heading text-text">
          {title}
          {badge}
        </h2>
        {href && (
          <Link href={href} className="inline-flex min-h-control-touch items-center text-sm font-semibold text-brand underline underline-offset-4 hover:text-brand-hover lg:min-h-control">
            {linkLabel ?? t("dashboard.seeAll")}
          </Link>
        )}
      </header>
      <div className={cn("flex flex-1 flex-col", BODY[size])}>
        {state === "loading" && <Skeleton variant="list" rows={SKELETON_ROWS[size]} className="p-4" />}
        {state === "error" && (
          <div className="p-4">
            <ErrorState title={t("dashboard.blockFailed", { title })} reference={reference} onRetry={onRetry ?? reloadPage} />
          </div>
        )}
        {state === "ready" && empty && (
          <div className="flex flex-1 flex-col items-start justify-center gap-2 p-4">
            <p className="text-base text-text-muted">{empty.text}</p>
            {empty.action}
          </div>
        )}
        {state === "ready" && !empty && children}
      </div>
    </section>
  );
}
