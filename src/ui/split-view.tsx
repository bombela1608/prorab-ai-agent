import type { ReactNode } from "react";
import { cn } from "./cn";

export interface SplitViewProps {
  list: ReactNode;
  /** The details of the chosen entry, or what to show when nothing is chosen. */
  detail: ReactNode;
  /** True when an entry is chosen. Phones then show the details instead of the list. */
  selected: boolean;
}

/** List on the left, details on the right. On phones one at a time. See docs/ui/components.md#splitview. */
export function SplitView({ list, detail, selected }: SplitViewProps) {
  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <div className={cn(selected && "hidden lg:block")}>{list}</div>
      <div className={cn(!selected && "hidden lg:block")}>{detail}</div>
    </div>
  );
}
