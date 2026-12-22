"use client";

import * as Radix from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { t } from "./messages";
import { keepOpenOnToast } from "./toast";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** One sentence under the title. Screen readers read it with the title. */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom. The main one comes last. */
  actions?: ReactNode;
  /** A destructive question: the title is red. */
  destructive?: boolean;
}

/**
 * Short question or form. Keeps the focus inside and returns it when closed. Fills the screen below 640 px. Long
 * content scrolls inside, so the buttons stay on the screen.
 * See docs/ui/components.md#dialog.
 */
export function Dialog({ open, onOpenChange, title, description, children, actions, destructive = false }: DialogProps) {
  const [scrolls, body] = useScrolls();
  return (
    <Radix.Root open={open} onOpenChange={onOpenChange}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 bg-text/40" />
        <Radix.Content
          onInteractOutside={keepOpenOnToast}
          className={cn(
            "fixed z-50 flex flex-col bg-surface shadow-overlay focus:outline-none",
            "inset-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[calc(100dvh-2rem)] sm:w-[min(32rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card",
          )}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="flex items-start justify-between gap-4 p-6 pb-2">
            <Radix.Title className={cn("text-xl font-semibold", destructive ? "text-danger" : "text-text")}>{title}</Radix.Title>
            <Radix.Close className="rounded-control p-1 text-text-muted hover:bg-surface-muted" aria-label={t("common.close")}>
              <X aria-hidden size={20} />
            </Radix.Close>
          </div>
          {description && <Radix.Description className="px-6 text-base text-text-muted">{description}</Radix.Description>}
          {children && (
            // A body that scrolls takes the focus, so the keyboard can scroll it too.
            <div ref={body} tabIndex={scrolls ? 0 : undefined} className="flex-1 overflow-y-auto px-6 py-4 text-base">
              {children}
            </div>
          )}
          {actions && <div className="mt-auto flex flex-col-reverse gap-2 border-t border-border p-4 sm:flex-row sm:justify-end">{actions}</div>}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

/** Whether the element is taller than its box, watched while it is on the page. */
function useScrolls() {
  const [scrolls, setScrolls] = useState(false);
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const check = () => setScrolls(element.scrollHeight > element.clientHeight);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);
  return [scrolls, ref] as const;
}
