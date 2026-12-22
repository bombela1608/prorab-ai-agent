import type { ReactNode } from "react";

/** A list of records as links: the first line names the record, the second says its state. */
export function RecordList({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-border rounded-card border border-border bg-surface">
      {children}
    </ul>
  );
}

export function RecordRow({ href, title, meta, extra }: { href: string; title: string; meta: string; extra?: string }) {
  return (
    <li>
      <a href={href} className="flex min-h-control-touch flex-col gap-0.5 px-4 py-3 hover:bg-page focus-visible:bg-page">
        <span className="font-medium text-text underline-offset-2 [a:hover_&]:underline">{title}</span>
        <span className="text-sm text-text-muted">{meta}</span>
        {extra && <span className="text-sm text-text-muted">{extra}</span>}
      </a>
    </li>
  );
}

/** A heading of a page of a signed-in customer. */
export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="font-heading text-2xl font-semibold">{children}</h1>;
}
