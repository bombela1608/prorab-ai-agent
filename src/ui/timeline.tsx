import type { ReactNode } from "react";

export interface TimelineColumn {
  key: string;
  /** The heading of the column, such as "Mon 9". */
  label: string;
}

export interface TimelineRow {
  id: string;
  /** Names the row, such as an employee. It is the title of the card on phones. */
  label: ReactNode;
  /** One cell over all columns instead of a cell per column, such as "Opening hours" for a week without shifts. */
  span?: ReactNode;
}

export interface TimelineProps<Row extends TimelineRow> {
  /** What the chart plans, for screen readers, such as "Shifts of June 9–15". */
  caption: string;
  /** The heading of the column of the row names, such as "Employee". */
  rowHeader: string;
  columns: readonly TimelineColumn[];
  rows: readonly Row[];
  /** The content of a row in a column: the bars, such as shifts and time off, and the buttons to add one. */
  cell: (row: Row, column: TimelineColumn) => ReactNode;
}

/**
 * Planning chart: a row per person or place, a column per day, the bars in the cells. Below 640 px each row becomes a
 * card with a line per column. See docs/ui/components.md#timeline.
 */
export function Timeline<Row extends TimelineRow>({ caption, rowHeader, columns, rows, cell }: TimelineProps<Row>) {
  return (
    <div>
      <div className="hidden overflow-x-auto rounded-card border border-border bg-surface shadow-card sm:block">
        <table className="w-full min-w-[48rem] table-fixed border-collapse text-left text-base">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border bg-surface-muted">
              <th scope="col" className="sticky left-0 w-40 bg-surface-muted px-3 py-2 text-sm font-semibold text-text-muted">
                {rowHeader}
              </th>
              {columns.map((column) => (
                <th key={column.key} scope="col" className="px-2 py-2 text-sm font-semibold text-text-muted">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border last:border-0">
                <th scope="row" className="sticky left-0 bg-surface px-3 py-2 align-top font-medium">
                  {row.label}
                </th>
                {row.span !== undefined ? (
                  <td colSpan={columns.length} className="px-2 py-2 align-top">
                    {row.span}
                  </td>
                ) : (
                  columns.map((column) => (
                    <td key={column.key} className="border-l border-border px-2 py-2 align-top">
                      {cell(row, column)}
                    </td>
                  ))
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 sm:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={row.id} className="rounded-card border border-border bg-surface p-4 shadow-card">
            <p className="font-medium">{row.label}</p>
            {row.span !== undefined ? (
              <div className="mt-2">{row.span}</div>
            ) : (
              <dl className="mt-2 grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 text-sm">
                {columns.map((column) => (
                  <div key={column.key} className="contents">
                    <dt className="min-h-control content-center text-text-muted">{column.label}</dt>
                    <dd>{cell(row, column)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
