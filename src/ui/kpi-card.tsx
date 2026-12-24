import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";

/** Which way a number went against the period before. The text says it too, so colour never carries it alone. */
export type TrendDirection = "up" | "down" | "same";

export interface KpiCardProps {
  /** What the number counts, such as "Revenue". */
  label: string;
  /** The number, formatted. */
  value: ReactNode;
  /** The change against the period before, with the word of its direction, such as "Up 12% against the days before". */
  trend?: { direction: TrendDirection; text: string };
  /** Another line, such as the overdue part of what is unpaid. */
  detail?: ReactNode;
  /** A small chart of the number over time, such as a Sparkline. */
  chart?: ReactNode;
  /** The icon of what the number counts, such as a banknote for Revenue. Decoration: the label says it. */
  icon?: ReactNode;
  /** The list that the number comes from. The whole card opens it. */
  href?: string;
  className?: string;
}

const TREND = {
  up: { icon: ArrowUp, tone: "bg-success-soft text-success" },
  down: { icon: ArrowDown, tone: "bg-danger-soft text-danger" },
  same: { icon: ArrowRight, tone: "bg-surface-muted text-text-muted" },
} as const;

/** One number of the dashboard, which opens its list (PILOT-F7). See docs/ui/components.md#kpicard. */
export function KpiCard({ label, value, trend, detail, chart, icon, href, className }: KpiCardProps) {
  const Arrow = trend ? TREND[trend.direction].icon : null;
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-text-muted">{label}</span>
        {icon && (
          <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand">
            {icon}
          </span>
        )}
      </span>
      <span className="flex flex-wrap items-end justify-between gap-2">
        <span className="text-2xl font-bold tracking-heading text-text tabular-nums">{value}</span>
        {chart}
      </span>
      {trend && Arrow && (
        <span className="flex items-start gap-1.5 text-sm text-text-muted">
          <span aria-hidden className={cn("mt-px flex size-5 shrink-0 items-center justify-center rounded-full", TREND[trend.direction].tone)}>
            <Arrow size={14} strokeWidth={2.5} />
          </span>
          {trend.text}
        </span>
      )}
      {detail && <span className="text-sm text-text-muted">{detail}</span>}
    </>
  );
  // A thin band of the brand on top, as the cards of the site.
  const box = "relative flex min-h-24 flex-col gap-1 overflow-hidden rounded-card border border-border bg-surface p-5 shadow-card before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-brand before:opacity-70 before:content-['']";
  return href ? (
    <Link href={href} className={cn(box, "hover:border-brand focus-visible:outline-2", className)}>
      {body}
    </Link>
  ) : (
    <div className={cn(box, className)}>{body}</div>
  );
}
