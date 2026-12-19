"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn";
import type { Tone } from "./callout";
import { t } from "./messages";

export interface ToastInput {
  tone?: Tone;
  message: string;
  /** Takes the change back, when that is possible. */
  undo?: () => void;
  undoLabel?: string;
  /** Another next step, such as opening the record the message is about. */
  action?: { label: string; run: () => void };
  /** How long the toast stays, in ms, when an undo has a fixed time, such as finishing a task. */
  ms?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

const TONE_BORDER: Record<Tone, string> = {
  info: "border-info",
  success: "border-success",
  warning: "border-warning",
  danger: "border-danger",
};

/**
 * Marks each toast, so open dialogs and drawers do not take a press on a toast for a press outside them. On each toast,
 * not only on their layer: a toast closed by the press is already out of the page when the dialog checks the press.
 */
const TOAST_LAYER = "data-toast-layer";

/**
 * For onInteractOutside of dialogs and drawers: a press on a toast, such as its Close, leaves them open (#284). The
 * event names the press in its detail.
 */
export function keepOpenOnToast(event: CustomEvent<{ originalEvent: Event }>) {
  const target = event.detail.originalEvent.target;
  if (target instanceof Element && target.closest(`[${TOAST_LAYER}]`)) event.preventDefault();
}

/** How long a toast stays, in ms. Long enough to read and to press undo. */
export const TOAST_MS = 6000;

/** Short results of actions, announced to screen readers. See docs/ui/components.md#toast. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
  const show = useCallback(
    (toast: ToastInput) => {
      const id = next.current++;
      setItems((current) => [...current.slice(-2), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.ms ?? TOAST_MS);
    },
    [dismiss],
  );
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {/*
        Above dialogs and drawers (z-50), at the top in the middle: there a toast covers neither the buttons at the bottom
        of an open panel nor, on a computer, the panel at the right (#284).
      */}
      <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-4 top-4 z-[60] flex flex-col items-center gap-2">
        {items.map((item) => (
          <div
            key={item.id}
            {...{ [TOAST_LAYER]: "" }}
            className={cn(
              "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-control border-l-4 bg-surface p-3 text-base text-text shadow-overlay",
              TONE_BORDER[item.tone ?? "success"],
            )}
          >
            <p className="flex-1">{item.message}</p>
            {item.undo && (
              <button
                type="button"
                className="rounded-control px-2 py-1 font-medium text-brand hover:bg-brand-soft"
                onClick={() => {
                  item.undo?.();
                  dismiss(item.id);
                }}
              >
                {item.undoLabel ?? t("common.undo")}
              </button>
            )}
            {item.action && (
              <button
                type="button"
                className="rounded-control px-2 py-1 font-medium text-brand hover:bg-brand-soft"
                onClick={() => {
                  item.action?.run();
                  dismiss(item.id);
                }}
              >
                {item.action.label}
              </button>
            )}
            <button type="button" onClick={() => dismiss(item.id)} className="rounded-control p-1 text-text-muted hover:bg-surface-muted" aria-label={t("common.close")}>
              <X aria-hidden size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Shows a toast. Outside a ToastProvider it does nothing, so components also work alone in Storybook. */
export function useToast(): (toast: ToastInput) => void {
  return useContext(ToastContext) ?? (() => undefined);
}
