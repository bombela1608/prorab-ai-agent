"use client";

import { Loader2 } from "lucide-react";
import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";
import { t } from "./messages";

export type ButtonTone = "primary" | "secondary" | "quiet" | "danger" | "dangerQuiet";

// Hover only on an enabled button: a disabled one that changed under the pointer looked clickable (#258).
const TONES: Record<ButtonTone, string> = {
  primary: "bg-brand text-on-brand enabled:hover:bg-brand-hover border border-transparent",
  secondary: "bg-surface text-text border border-border-input enabled:hover:border-brand enabled:hover:bg-brand-soft enabled:hover:text-brand",
  quiet: "bg-transparent text-brand border border-transparent enabled:hover:bg-brand-soft",
  danger: "bg-danger text-on-brand border border-transparent enabled:hover:opacity-90",
  // A destructive action in a row or list, such as Remove: red, not filled. The filled danger is for its confirmation.
  dangerQuiet: "bg-surface text-danger border border-danger/40 enabled:hover:border-danger enabled:hover:bg-danger-soft",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Main, secondary, quiet, danger, or dangerQuiet for a destructive action in a row. A page or dialog has at most one main button. */
  tone?: ButtonTone;
  /** Shows that the action runs. The button stays focusable and does not run twice. */
  pending?: boolean;
  /** Disables the button and says why, for "allowed, but not in this state". */
  disabledReason?: string;
  /** Icon before the text, 16 px. */
  icon?: ReactNode;
  /** 48 px high, for phones and shared tablets. */
  touch?: boolean;
}

/** Button that names its action. See docs/ui/components.md#button. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { tone = "secondary", pending = false, disabledReason, icon, touch = false, className, children, disabled, onClick, type = "button", ...rest },
  ref,
) {
  const reasonId = useId();
  const unavailable = disabled || Boolean(disabledReason);
  return (
    <>
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-pill px-4 text-base font-semibold whitespace-nowrap",
          "transition-colors duration-[var(--motion-fast)] disabled:cursor-not-allowed disabled:opacity-60",
          touch ? "min-h-control-touch" : "min-h-control-touch lg:min-h-control",
          TONES[tone],
          className,
        )}
        disabled={unavailable}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        aria-describedby={disabledReason ? reasonId : undefined}
        title={disabledReason}
        onClick={(event) => {
          if (pending) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
        {...rest}
      >
        {pending ? <Loader2 aria-hidden size={16} className="animate-spin" /> : icon}
        {children}
      </button>
      {disabledReason && (
        <span id={reasonId} className="sr-only">
          {t("common.notAllowedHere", { reason: disabledReason })}
        </span>
      )}
    </>
  );
});
