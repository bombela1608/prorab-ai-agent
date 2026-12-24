import { cn } from "../cn";

// A small line of a few values, in plain SVG (PILOT-F7.D2). Chart packages come with v1.0 (docs/tech-stack.md).

/** Size of the line in CSS pixels: as wide as a card's number, as high as one line of text. */
const WIDTH = 96;
const HEIGHT = 28;
/** Room for the stroke and the dot of the last value, so neither is cut at the edge. */
const PAD = 3;
/** The tint of the area under the line: light enough that the line keeps its contrast against it. */
const AREA_OPACITY = 0.12;

export interface SparklineProps {
  /** The values, the oldest first. Fewer than two draw nothing. */
  values: readonly number[];
  /** The text alternative: what the line shows, with its first and last value. */
  label: string;
  className?: string;
}

/** The points of the line in the box, the lowest value at the bottom; equal values make a line in the middle. */
export function sparklinePoints(values: readonly number[]): [number, number][] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const step = (WIDTH - 2 * PAD) / (values.length - 1);
  return values.map((value, index) => [PAD + index * step, high === low ? HEIGHT / 2 : HEIGHT - PAD - ((value - low) / (high - low)) * (HEIGHT - 2 * PAD)]);
}

/** A trend of a few values, such as the revenue of the last 8 weeks. See docs/ui/components.md#sparkline. */
export function Sparkline({ values, label, className }: SparklineProps) {
  if (values.length < 2) return null;
  const points = sparklinePoints(values);
  const [lastX, lastY] = points[points.length - 1];
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} className={cn("shrink-0 text-brand", className)}>
      {/* The area under the line, in a soft tint of the line: the shape of the trend reads at a glance. */}
      <polygon points={`${points[0][0].toFixed(1)},${HEIGHT} ${line} ${lastX.toFixed(1)},${HEIGHT}`} fill="currentColor" opacity={AREA_OPACITY} />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lastX.toFixed(1)} cy={lastY.toFixed(1)} r={PAD - 0.5} fill="currentColor" />
    </svg>
  );
}
