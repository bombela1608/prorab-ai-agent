"use client";

import { useState } from "react";
import { cn } from "../cn";
import { t } from "../messages";

// Bars in plain SVG for the dashboard (PILOT-F7.D3, D5, D6). Chart packages come with v1.0 (docs/tech-stack.md).

/** Height of the drawing area of upright bars, in CSS pixels. */
const HEIGHT = 120;
/** Width of one bar's slot in the drawing; the drawing stretches to the width of the block. */
const SLOT = 10;
/** Share of a slot that the bar takes; the rest is the gap between bars. */
const BAR_SHARE = 0.7;
/** The least height of a bar above 0, so a small value still shows as a bar. */
const MIN_BAR = 2;

export interface Bar {
  key: string;
  /** The short label under the bar, such as "Dec 14" or "Mon". */
  label: string;
  /** The full name for reading and for the table, such as "Week of December 14, 2026". */
  name: string;
  value: number;
  /** The value as people read it, such as "$169.76". */
  text: string;
  /** The bar of now, such as this week: a darker colour and the word of `currentLabel`. */
  current?: boolean;
  /** Where the bar leads, such as the calendar on that day. */
  href?: string;
}

export interface BarChartProps {
  bars: readonly Bar[];
  /** The name of the chart, such as "Revenue by week". */
  title: string;
  /** The word of the current bar, such as "This week". */
  currentLabel?: string;
  /** The headers of the table with the same numbers: of the names and of the values. */
  nameHeader: string;
  valueHeader: string;
  className?: string;
}

/**
 * Upright bars, one per value, with the value of a bar on hover, focus and tap, and a table with the same numbers.
 * See docs/ui/components.md#barchart.
 */
export function BarChart({ bars, title, currentLabel, nameHeader, valueHeader, className }: BarChartProps) {
  const fallback = bars.find((bar) => bar.current) ?? bars[bars.length - 1];
  const [active, setActive] = useState<string | null>(null);
  const shown = bars.find((bar) => bar.key === active) ?? fallback;
  const high = Math.max(...bars.map((bar) => bar.value), 0);
  const heightOf = (value: number) => (high === 0 || value <= 0 ? 0 : Math.max(MIN_BAR, (value / high) * HEIGHT));
  const width = bars.length * SLOT;
  const describe = (bar: Bar) => `${bar.name}${bar.current && currentLabel ? `, ${currentLabel}` : ""}: ${bar.text}`;

  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <figcaption className="sr-only">{title}</figcaption>
      {/* The value of the bar that is pointed at, focused or tapped; the current one before. */}
      <p role="status" className="min-h-6 text-sm text-text">
        {shown && (
          <>
            <span className="text-text-muted">{shown.name}: </span>
            <span className="font-semibold tabular-nums">{shown.text}</span>
            {shown.current && currentLabel && <span className="text-text-muted"> ({currentLabel})</span>}
          </>
        )}
      </p>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" className="h-32 w-full" role="group" aria-label={title} onMouseLeave={() => setActive(null)}>
        {/* The line of 0, so weeks without a value still show where they are. */}
        <line x1={0} y1={HEIGHT} x2={width} y2={HEIGHT} className="stroke-border" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {bars.map((bar, index) => {
          const height = heightOf(bar.value);
          const shape = (
            <rect
              x={index * SLOT + (SLOT * (1 - BAR_SHARE)) / 2}
              y={HEIGHT - height}
              width={SLOT * BAR_SHARE}
              height={height}
              className={cn(bar.current ? "fill-brand-hover" : "fill-brand", shown?.key === bar.key ? "opacity-100" : "opacity-80")}
            />
          );
          // The whole slot reacts, so a bar of 0 can be pointed at and tapped too.
          const area = <rect x={index * SLOT} y={0} width={SLOT} height={HEIGHT} className="fill-transparent" />;
          const events = { onMouseEnter: () => setActive(bar.key), onFocus: () => setActive(bar.key), onClick: () => setActive(bar.key) };
          return bar.href ? (
            // An SVG link: a plain page load, as Next.js links are HTML elements.
            <a key={bar.key} href={bar.href} aria-label={describe(bar)} className="focus-visible:outline-2" {...events}>
              {area}
              {shape}
            </a>
          ) : (
            <g key={bar.key} role="img" tabIndex={0} aria-label={describe(bar)} className="cursor-pointer focus-visible:outline-2" {...events}>
              {area}
              {shape}
            </g>
          );
        })}
      </svg>
      <div className="flex text-center text-xs text-text-muted" aria-hidden>
        {bars.map((bar, index) => (
          // On a phone every other label, counted from the last, so they do not run into each other.
          <span key={bar.key} className={cn("min-w-0 flex-1 whitespace-nowrap", (bars.length - 1 - index) % 2 === 1 && "invisible sm:visible", bar.current && "font-semibold text-text")}>
            {bar.label}
          </span>
        ))}
      </div>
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
                <th scope="col" className="py-1 text-right font-medium">
                  {valueHeader}
                </th>
              </tr>
            </thead>
            <tbody>
              {bars.map((bar) => (
                <tr key={bar.key} className="border-b border-border last:border-0">
                  <th scope="row" className="py-1 pr-4 font-normal">
                    {bar.name}
                    {bar.current && currentLabel ? ` (${currentLabel})` : ""}
                  </th>
                  <td className="py-1 text-right">{bar.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
