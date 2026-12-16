import type { ReactNode } from "react";
import { cn } from "./cn";

export interface EmptyStateProps {
  /** What the page is for, or that nothing matches. */
  title: ReactNode;
  description?: ReactNode;
  /** The first action, such as "Add employee", or "Clear filters" for no results. */
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

/** First use of a page, or no results. See docs/ui/components.md#emptystate. */
export function EmptyState({ title, description, action, icon, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-4 py-12 text-center", className)}>
      {icon && <div className="text-text-muted" aria-hidden>{icon}</div>}
      <p className="text-lg font-semibold text-text">{title}</p>
      {description && <p className="max-w-md text-base text-text-muted">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
