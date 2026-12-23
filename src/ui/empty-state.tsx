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
      {icon && (
        <div aria-hidden className="relative mb-1 flex size-16 items-center justify-center rounded-full bg-brand-soft text-brand ring-8 ring-brand-soft/50">
          {icon}
          <span className="absolute top-0 right-0 size-3 rounded-full bg-accent" />
        </div>
      )}
      <p className="text-xl font-bold tracking-heading text-text">{title}</p>
      {description && <p className="max-w-md text-base text-text-muted">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
