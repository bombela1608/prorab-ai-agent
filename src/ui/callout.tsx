import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

export type Tone = "info" | "success" | "warning" | "danger";

const TONES: Record<Tone, { box: string; icon: typeof Info }> = {
  info: { box: "bg-info-soft border-info text-text", icon: Info },
  success: { box: "bg-success-soft border-success text-text", icon: CheckCircle2 },
  warning: { box: "bg-warning-soft border-warning text-text", icon: AlertTriangle },
  danger: { box: "bg-danger-soft border-danger text-text", icon: XCircle },
};

const ICON_COLOR: Record<Tone, string> = {
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export interface CalloutProps {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  /** A button or link that helps, such as "Try again". */
  action?: ReactNode;
  /** Announces the message to screen readers when it appears. Use for results of actions. */
  live?: boolean;
  className?: string;
}

/** Message in the page. Color never carries the meaning alone: there is always an icon and a text. See docs/ui/components.md#callout. */
export function Callout({ tone = "info", title, children, action, live = false, className }: CalloutProps) {
  const Icon = TONES[tone].icon;
  return (
    <div
      role={live ? (tone === "danger" || tone === "warning" ? "alert" : "status") : undefined}
      className={cn("flex gap-3 rounded-control border-l-4 p-4 text-base", TONES[tone].box, className)}
    >
      <Icon aria-hidden size={20} className={cn("mt-0.5 shrink-0", ICON_COLOR[tone])} />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-text">{children}</div>}
        {action && <div className="pt-2">{action}</div>}
      </div>
    </div>
  );
}
