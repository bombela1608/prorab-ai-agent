import type { ReactNode } from "react";
import { cn } from "./cn";

export interface EmptyStateProps {
  /** What the page is for, or that nothing matches. */
  title: ReactNode;
  description?: ReactNode;
  /** The first action, such as "Add employee", or "Clear filters" for no results. */
  action?: ReactNode;
  /** The icon of the page. With an icon the empty state shows a small drawing around it, in the colours of the site. */
  icon?: ReactNode;
  className?: string;
}

/**
 * A drawing of two blank sheets on a soft circle, with the dots of the site, around the icon of the page. Inline SVG in
 * the tokens of the theme, so it follows a white-label brand and needs no image from elsewhere (strict CSP). Decoration
 * only: hidden from screen readers.
 */
function Scene({ icon }: { icon: ReactNode }) {
  return (
    <div aria-hidden className="relative mb-2 h-32 w-48">
      <svg viewBox="0 0 192 128" className="absolute inset-0 size-full" focusable="false">
        <circle cx="96" cy="66" r="56" className="fill-brand-soft" />
        <circle cx="96" cy="66" r="44" className="fill-surface-muted" />
        {/* A sheet on the left, tilted back. */}
        <g transform="rotate(-10 52 70)">
          <rect x="26" y="44" width="52" height="64" rx="8" className="fill-surface stroke-border" strokeWidth="2" />
          <rect x="34" y="56" width="28" height="5" rx="2.5" className="fill-border" />
          <rect x="34" y="67" width="36" height="5" rx="2.5" className="fill-border" />
          <rect x="34" y="78" width="20" height="5" rx="2.5" className="fill-border" />
        </g>
        {/* A sheet on the right, tilted forward, with a small bar chart. */}
        <g transform="rotate(9 140 70)">
          <rect x="114" y="40" width="52" height="64" rx="8" className="fill-surface stroke-border" strokeWidth="2" />
          <rect x="124" y="76" width="7" height="16" rx="2" className="fill-logo" opacity="0.55" />
          <rect x="136" y="66" width="7" height="26" rx="2" className="fill-logo" opacity="0.75" />
          <rect x="148" y="56" width="7" height="36" rx="2" className="fill-brand" opacity="0.85" />
          <rect x="122" y="50" width="26" height="5" rx="2.5" className="fill-border" />
        </g>
        <circle cx="30" cy="26" r="5" className="fill-accent" />
        <circle cx="170" cy="22" r="3.5" className="fill-logo-accent" />
        <circle cx="178" cy="108" r="4" className="fill-logo" opacity="0.6" />
        <circle cx="14" cy="96" r="3" className="fill-brand" opacity="0.4" />
        {/* A sparkle above the middle. */}
        <path d="M150 8 l2.5 6.5 6.5 2.5 -6.5 2.5 -2.5 6.5 -2.5 -6.5 -6.5 -2.5 6.5 -2.5z" className="fill-logo-accent" />
      </svg>
      <div className="absolute top-1/2 left-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-brand shadow-card ring-4 ring-brand-soft">
        {icon}
      </div>
    </div>
  );
}

/** First use of a page, or no results. See docs/ui/components.md#emptystate. */
export function EmptyState({ title, description, action, icon, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-4 py-12 text-center", className)}>
      {icon && <Scene icon={icon} />}
      <p className="text-xl font-bold tracking-heading text-text">{title}</p>
      {description && <p className="max-w-md text-base text-text-muted">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
