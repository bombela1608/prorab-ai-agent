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
 * such as the list column of the inbox, the views wrap onto a second line: the row never scrolls. See docs/ui/components.md#tabs.
 */
export function Tabs({ label, items, value }: { label: string; items: TabItem[]; value: string }) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap gap-x-0.5 border-b border-border sm:gap-x-1">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === value ? "page" : undefined}
          className={cn("-mb-px shrink-0 border-b-2 px-2 py-2 text-sm font-semibold transition-colors duration-[var(--motion-fast)] sm:px-3 sm:text-base", item.key === value ? "border-brand text-text" : "border-transparent text-text-muted hover:border-border-input hover:text-text")}
        >
          {item.label}
          {item.count != null && <span className="ml-1.5 rounded-pill bg-surface-muted px-1.5 text-sm text-text-muted sm:ml-2 sm:px-2">{item.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
