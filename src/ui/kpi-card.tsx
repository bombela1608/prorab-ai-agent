import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";

export interface KpiCardProps {
  /** What the number counts, such as "Revenue". */
  label: string;
  /** The number, formatted. */
  value: ReactNode;
  /** The change against the period before, such as "+12% against the period before". */
  change?: ReactNode;
  /** Another line, such as the overdue part of what is unpaid. */
  detail?: ReactNode;
  /** The list that the number comes from. The whole card opens it. */
  href?: string;
  className?: string;
}

/** One number of the dashboard, which opens its list (PILOT-F7). See docs/ui/components.md#kpicard. */
export function KpiCard({ label, value, change, detail, href, className }: KpiCardProps) {
  const body = (
    <>
      <span className="text-sm font-medium text-text-muted">{label}</span>
      <span className="text-2xl font-semibold text-text tabular-nums">{value}</span>
      {change && <span className="text-sm text-text-muted">{change}</span>}
      {detail && <span className="text-sm text-text-muted">{detail}</span>}
    </>
  );
  const box = "flex min-h-24 flex-col gap-1 rounded-card border border-border bg-surface p-4";
  return href ? (
    <Link href={href} className={cn(box, "hover:bg-surface-muted focus-visible:outline-2", className)}>
      {body}
    </Link>
  ) : (
    <div className={cn(box, className)}>{body}</div>
  );
}
