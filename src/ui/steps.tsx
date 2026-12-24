import { AlertCircle, Check } from "lucide-react";
import Link from "next/link";
import { cn } from "./cn";
import { t } from "./messages";

export type StepState = "done" | "current" | "next" | "failed";

export interface Step {
  key: string;
  label: string;
  state: StepState;
  /** The page of the step. A step without a page is plain text. */
  href?: string;
}

export interface StepsProps {
  /** The name of the list for screen readers, such as "Get started". */
  label: string;
  steps: Step[];
}

const MARK: Record<StepState, string> = {
  done: "border-success bg-success text-on-brand",
  current: "border-brand bg-brand-soft text-brand ring-4 ring-brand-soft",
  next: "border-border-input bg-surface text-text-muted",
  failed: "border-danger bg-surface text-danger",
};

/** Progress of a longer flow: done, current, next and failed steps, each with its page. See docs/ui/components.md#steps. */
export function Steps({ label, steps }: StepsProps) {
  return (
    <ol aria-label={label} className="flex flex-col gap-1">
      {steps.map((step, index) => {
        const mark = (
          <span aria-hidden className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold", MARK[step.state])}>
            {step.state === "done" ? <Check size={16} /> : step.state === "failed" ? <AlertCircle size={16} /> : index + 1}
          </span>
        );
        const text = (
          <>
            {mark}
            <span className={cn("text-base", step.state === "current" ? "font-semibold text-text" : "text-text")}>{step.label}</span>
            <span className="sr-only">, {t(`fields.steps.${step.state}`)}</span>
          </>
        );
        return (
          <li key={step.key} aria-current={step.state === "current" ? "step" : undefined} className="relative">
            {/* The rail from this mark to the next one: success once this step is done. It runs behind the marks. */}
            {index < steps.length - 1 && (
              <span aria-hidden className={cn("absolute top-1/2 left-5.25 h-[calc(100%+0.25rem)] w-0.5", step.state === "done" ? "bg-success" : "bg-border")} />
            )}
            {step.href ? (
              <Link href={step.href} className="flex min-h-control-touch lg:min-h-control items-center gap-3 rounded-control px-2 py-1 hover:bg-surface-muted">
                {text}
              </Link>
            ) : (
              <div className="flex min-h-control items-center gap-3 px-2 py-1">{text}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
