"use client";

import * as Radix from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import { cn } from "./cn";
import { t } from "./messages";
import { keepOpenOnToast } from "./toast";

export interface DrawerProps {
  open: boolean;
  /** Called when the drawer closes, after asking if there are unsaved changes. */
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** Buttons at the bottom, such as Cancel and Save. */
  footer?: ReactNode;
  /** True while the form has unsaved changes. Closing then asks first. */
  dirty?: boolean;
}

const FIELDS = "input:not([type=hidden]), select, textarea";

/** Side panel for quick create or edit. Fills the screen below 640 px. See docs/ui/components.md#drawer. */
export function Drawer({ open, onClose, title, children, footer, dirty = false }: DrawerProps) {
  const [asking, setAsking] = useState(false);
  // The element that had the focus when the drawer opened gets it back when the drawer closes or goes away, also when
  // the page opened the drawer through the URL rather than a trigger, which Radix would not return to.
  const opener = useRef<HTMLElement | null>(null);
  const requestClose = () => (dirty ? setAsking(true) : onClose());
  return (
    <>
      <Radix.Root open={open} onOpenChange={(next) => !next && requestClose()}>
        <Radix.Portal>
          <Radix.Overlay className="fixed inset-0 z-40 bg-text/40" />
          <Radix.Content
            aria-describedby={undefined}
            onInteractOutside={keepOpenOnToast}
            onOpenAutoFocus={(event) => {
              opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              // The first field that can take the focus gets it, not the close button. Otherwise Radix chooses.
              const content = event.currentTarget as HTMLElement | null;
              const field = [...(content?.querySelectorAll<HTMLElement>(FIELDS) ?? [])].find((element) => !element.matches(":disabled") && element.getClientRects().length > 0);
              if (field) {
                event.preventDefault();
                field.focus();
              }
            }}
            onCloseAutoFocus={(event) => {
              if (!opener.current?.isConnected) return;
              event.preventDefault();
              opener.current.focus();
            }}
            className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-surface shadow-overlay focus:outline-none sm:w-[28rem]"
          >
            <div className="flex items-center justify-between gap-4 border-b border-border p-4">
              <Radix.Title className="text-xl font-semibold text-text">{title}</Radix.Title>
              <button
                type="button"
                onClick={requestClose}
                className="rounded-control p-1 text-text-muted hover:bg-surface-muted"
                aria-label={t("common.close")}
              >
                <X aria-hidden size={20} />
              </button>
            </div>
            <div className={cn("flex-1 overflow-y-auto p-4")}>{children}</div>
            {footer && <div className="flex flex-col-reverse gap-2 border-t border-border p-4 sm:flex-row sm:justify-end">{footer}</div>}
          </Radix.Content>
        </Radix.Portal>
      </Radix.Root>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("common.discardTitle")}
        consequence={t("common.discardConsequence")}
        confirmLabel={t("common.discardConfirm")}
        destructive
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </>
  );
}
