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
  /** The list that the number comes from. The whole card opens it. */
  href?: string;
  className?: string;
}

const TREND = {
  up: { icon: ArrowUp, tone: "text-success" },
  down: { icon: ArrowDown, tone: "text-danger" },
  same: { icon: ArrowRight, tone: "text-text-muted" },
} as const;

/** One number of the dashboard, which opens its list (PILOT-F7). See docs/ui/components.md#kpicard. */
export function KpiCard({ label, value, trend, detail, chart, href, className }: KpiCardProps) {
  const Arrow = trend ? TREND[trend.direction].icon : null;
  const body = (
    <>
      <span className="text-sm font-medium text-text-muted">{label}</span>
      <span className="flex flex-wrap items-end justify-between gap-2">
        <span className="text-2xl font-bold tracking-heading text-text tabular-nums">{value}</span>
        {chart}
      </span>
      {trend && Arrow && (
        <span className="flex items-start gap-1 text-sm text-text-muted">
          <Arrow aria-hidden size={16} className={cn("mt-0.5 shrink-0", TREND[trend.direction].tone)} />
          {trend.text}
        </span>
      )}
      {detail && <span className="text-sm text-text-muted">{detail}</span>}
    </>
  );
  const box = "flex min-h-24 flex-col gap-1 rounded-card border border-border bg-surface p-5 shadow-card";
  return href ? (
    <Link href={href} className={cn(box, "hover:border-brand focus-visible:outline-2", className)}>
      {body}
    </Link>
  ) : (
    <div className={cn(box, className)}>{body}</div>
  );
}
