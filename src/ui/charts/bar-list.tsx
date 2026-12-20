import Link from "next/link";
import { cn } from "../cn";
import { t } from "../messages";

// Horizontal bars in plain SVG for the dashboard (PILOT-F7.D6), one row per item, each a link to its list. Chart
// packages come with v1.0 (docs/tech-stack.md).

/** Width of the drawing of one bar; it stretches to the width of the row. */
const WIDTH = 100;
/** The least length of a bar above 0, so a small count still shows as a bar. */
const MIN_BAR = 1;

export interface BarRow {
  key: string;
  /** The name of the row, such as the name of a stage. */
  name: string;
  value: number;
  /** The value as people read it, such as "3 leads". */
  text: string;
  /** The share of the total as people read it, such as "25%". */
  share: string;
  /** The list the row opens. */
  href: string;
}

export interface BarListProps {
  rows: readonly BarRow[];
  /** The name of the chart, such as "Leads by stage". */
  title: string;
  /** The headers of the table with the same numbers: of the names, the values and the shares. */
  nameHeader: string;
  valueHeader: string;
  shareHeader: string;
  className?: string;
}

/** The share of a value in a total as a whole percent, such as "25%"; 0% when the total is 0. */
export function shareOf(value: number, total: number, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(total > 0 ? value / total : 0);
}

/**
 * Horizontal bars, one per row, in their order, each with its value and share in words and a link to its list, and a
 * table with the same numbers. See docs/ui/components.md#barlist.
 */
export function BarList({ rows, title, nameHeader, valueHeader, shareHeader, className }: BarListProps) {
  const high = Math.max(...rows.map((row) => row.value), 0);
  const lengthOf = (value: number) => (high === 0 || value <= 0 ? 0 : Math.max(MIN_BAR, (value / high) * WIDTH));
  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <figcaption className="sr-only">{title}</figcaption>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.key}>
            <Link href={row.href} className="group block min-h-control-touch rounded-control px-2 py-1.5 hover:bg-surface-muted focus-visible:outline-2 lg:min-h-control">
              <span className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-text group-hover:underline">{row.name}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-semibold text-text">{row.text}</span>
                  <span className="text-text-muted"> · {row.share}</span>
                </span>
              </span>
              <svg viewBox={`0 0 ${WIDTH} 4`} preserveAspectRatio="none" className="mt-1 h-2 w-full" aria-hidden>
                <rect x={0} y={0} width={WIDTH} height={4} className="fill-surface-muted" />
                <rect x={0} y={0} width={lengthOf(row.value)} height={4} className="fill-brand" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-brand underline">{t("charts.showTable")}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th scope="col" className="py-1 pr-4 font-medium">
                  {nameHeader}
                </th>
                <th scope="col" className="py-1 pr-4 text-right font-medium">
                  {valueHeader}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {shareHeader}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-border last:border-0">
                  <th scope="row" className="py-1 pr-4 font-normal">
                    {row.name}
                  </th>
                  <td className="py-1 pr-4 text-right">{row.value}</td>
                  <td className="py-1 text-right">{row.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
