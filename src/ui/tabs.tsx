import Link from "next/link";
import { cn } from "./cn";

export interface TabItem {
  key: string;
  label: string;
  href: string;
  /** A number after the label, such as the orders of a customer. */
  count?: number | null;
}

/**
 * Views of one page or record, kept in the URL. Each view is a link, so it can be opened in a new tab. In a narrow place,
 * such as the list column of the inbox, the views are smaller, sized by the width of the row and not of the screen (a
 * container query: full size from 36 rem); if they still do not fit, they wrap onto a second line and the row never
 * scrolls. Each view is at least 48 px high below 1024 px, for touch. See docs/ui/components.md#tabs.
 */
export function Tabs({ label, items, value }: { label: string; items: TabItem[]; value: string }) {
  return (
    <nav aria-label={label} className="@container mb-4 flex flex-wrap gap-x-0.5 border-b border-border">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === value ? "page" : undefined}
          className={cn("-mb-px inline-flex min-h-control-touch shrink-0 items-center border-b-2 px-1.5 text-sm font-semibold transition-colors duration-[var(--motion-fast)] lg:min-h-control @xl:px-3 @xl:text-base", item.key === value ? "border-brand text-text" : "border-transparent text-text-muted hover:border-border-input hover:text-text")}
        >
          {item.label}
          {item.count != null && <span className="ml-1 rounded-pill bg-surface-muted px-1.5 text-sm text-text-muted @xl:ml-2 @xl:px-2">{item.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
