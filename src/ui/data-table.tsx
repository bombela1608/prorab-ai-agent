"use client";

import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { ErrorState } from "./error-state";
import { t } from "./messages";
import { Skeleton } from "./skeleton";

export interface Column<Row> {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** The column that names the row. It opens the row and is the title of the card on phones. */
  primary?: boolean;
  /** Right-aligned, for numbers and money. */
  numeric?: boolean;
  /** True when the row has no value here. The card on phones leaves the term out; the table keeps its cell (#357). */
  isEmpty?: (row: Row) => boolean;
}

export interface DataTableProps<Row extends { id: string }> {
  /** What the table lists, for screen readers, such as "Employees". */
  caption: string;
  columns: Column<Row>[];
  rows: readonly Row[];
  hasNextPage?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  /** True while new rows load after a filter changed. */
  loading?: boolean;
  /** Opens a row. Without it rows cannot be opened. */
  onOpen?: (row: Row) => void;
  /** Shown when there are no rows and no filter is active. */
  empty: ReactNode;
  /** Shown when there are no rows because of the filters. */
  noResults?: ReactNode;
  filtersActive?: boolean;
  /** False inside a frame of its own, such as a DashboardBlock: no border around the table, and lines between cards. */
  framed?: boolean;
  /** Loading more rows failed. */
  error?: { reference?: string | null; onRetry: () => void } | null;
}

/**
 * Table with paging and opening rows. Below 640 px the rows become cards.
 * States: loading, empty, no results, error. See docs/ui/components.md#datatable.
 */
export function DataTable<Row extends { id: string }>({
  caption,
  columns,
  rows,
  hasNextPage = false,
  onLoadMore,
  loadingMore = false,
  loading = false,
  onOpen,
  empty,
  noResults,
  filtersActive = false,
  error,
  framed = true,
}: DataTableProps<Row>) {
  const primary = columns.find((column) => column.primary) ?? columns[0];
  const others = columns.filter((column) => column !== primary);

  if (rows.length === 0) {
    if (loading) return <Skeleton variant="table" />;
    return <div className="rounded-card border border-border bg-surface shadow-card">{filtersActive && noResults ? noResults : empty}</div>;
  }

  const name = (row: Row) =>
    onOpen ? (
      // Below 1024 px an invisible box 48 px high around the name takes the tap; the name keeps its size.
      // It reaches 16 px up (the card padding) and 8 px down, where the details start, so it never covers a link in them.
      <button
        type="button"
        onClick={() => onOpen(row)}
        className="relative text-left font-medium text-brand before:absolute before:-inset-x-2 before:-top-4 before:-bottom-2 before:content-[''] hover:underline lg:before:hidden"
      >
        {primary.cell(row)}
      </button>
    ) : (
      <span className="font-medium">{primary.cell(row)}</span>
    );

  return (
    <div className="relative space-y-4" aria-busy={loading || undefined}>
      {/* While new rows load, a bar runs above the table. The rows keep full contrast. */}
      {loading && <div aria-hidden className="skeleton-delayed skeleton-shape absolute inset-x-0 -top-2 h-1 rounded-full bg-brand" />}
      <div className={cn("hidden overflow-x-auto bg-surface sm:block", framed && "rounded-card border border-border shadow-card")}>
        <table className="w-full border-collapse text-left text-base">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border bg-surface-muted">
              {[primary, ...others].map((column) => (
                <th key={column.key} scope="col" className={cn("px-4 py-3 text-sm font-bold text-text-muted", column.numeric && "text-right")}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border transition-colors duration-[var(--motion-fast)] last:border-0 hover:bg-surface-muted">
                <th scope="row" className="px-4 py-3 font-normal">
                  {name(row)}
                </th>
                {others.map((column) => (
                  <td key={column.key} className={cn("px-4 py-3 text-text", column.numeric && "text-right tabular-nums")}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className={cn("sm:hidden", framed ? "space-y-2" : "divide-y divide-border")} aria-label={caption}>
        {rows.map((row) => (
          <li key={row.id} className={cn("bg-surface p-4", framed && "rounded-card border border-border shadow-card")}>
            <div className="flex items-center justify-between gap-2">
              {name(row)}
              {onOpen && <ChevronRight aria-hidden size={16} className="shrink-0 text-text-muted" />}
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {others
                .filter((column) => !column.isEmpty?.(row))
                .map((column) => (
                  <div key={column.key} className="contents">
                    <dt className="text-text-muted">{column.header}</dt>
                    <dd className="text-text">{column.cell(row)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>

      {error && <ErrorState title={t("errors.pageFailed")} reference={error.reference} onRetry={error.onRetry} />}
      {hasNextPage && onLoadMore && !error && (
        <div className="flex justify-center">
          <Button onClick={onLoadMore} pending={loadingMore}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}
