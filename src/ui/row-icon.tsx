import type { ReactNode } from "react";
import { cn } from "./cn";

// The icon of a row in a list, in a soft tile of its tone. Decoration: the text of the row says what it is.

const TONES = {
  brand: "bg-brand-soft text-brand",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  success: "bg-success-soft text-success",
} as const;

export type RowIconTone = keyof typeof TONES;

/** An icon in a soft tile at the start of a row. See docs/ui/components.md#rowicon. */
export function RowIcon({ children, tone = "brand", className }: { children: ReactNode; tone?: RowIconTone; className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-control", TONES[tone], className)}>
      {children}
    </span>
  );
}
