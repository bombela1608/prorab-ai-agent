import { cn } from "./cn";

/** The radius of the ring in its 48 × 48 drawing; the stroke of 6 stays inside. */
const RADIUS = 20;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** `fluid` is md on a phone and lg from 640 px, where it stands beside a list instead of above it. */
const SIZES = {
  md: { box: "size-14", number: "text-base" },
  lg: { box: "size-20", number: "text-2xl" },
  fluid: { box: "size-14 sm:size-20", number: "text-base sm:text-2xl" },
} as const;

/**
 * How much of a list is done, as a ring that fills in the colour of success around the number done. Decoration: the
 * same count stands next to it in words, so screen readers skip it. See docs/ui/components.md#progressring.
 */
export function ProgressRing({ done, total, size = "md", className }: { done: number; total: number; size?: keyof typeof SIZES; className?: string }) {
  const share = total > 0 ? Math.min(done / total, 1) : 0;
  return (
    <span aria-hidden className={cn("relative inline-flex shrink-0 items-center justify-center", SIZES[size].box, className)}>
      <svg viewBox="0 0 48 48" className="absolute inset-0 size-full -rotate-90" focusable="false">
        <circle cx="24" cy="24" r={RADIUS} fill="none" strokeWidth="6" className="stroke-success-soft" />
        <circle
          cx="24"
          cy="24"
          r={RADIUS}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - share)}
          className="stroke-success transition-[stroke-dashoffset] duration-[var(--motion-base)]"
        />
      </svg>
      <span className={cn("relative font-bold text-text tabular-nums", SIZES[size].number)}>
        {done}
        <span className="text-xs font-semibold text-text-muted">/{total}</span>
      </span>
    </span>
  );
}
