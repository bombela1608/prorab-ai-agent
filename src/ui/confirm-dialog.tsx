"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { t } from "./messages";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** What will happen, in words, such as "The invoice is sent to maria@example.com." */
  consequence: ReactNode;
  /** The button names the action, such as "Delete location". */
  confirmLabel: string;
  onConfirm: () => void;
  /** The person must type this word first, for actions that cannot be undone. */
  typeToConfirm?: string;
  destructive?: boolean;
  pending?: boolean;
}

/** Repeats what will happen and asks. See docs/ui/components.md#confirmdialog. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel,
  onConfirm,
  typeToConfirm,
  destructive = false,
  pending = false,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const ready = !typeToConfirm || typed.trim() === typeToConfirm;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped("");
        onOpenChange(next);
      }}
      title={title}
      description={consequence}
      destructive={destructive}
      actions={
        <>
          <Button onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button
            tone={destructive ? "danger" : "primary"}
            pending={pending}
            disabledReason={ready ? undefined : t("common.typeFirst", { word: typeToConfirm })}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {typeToConfirm && (
        <div className="space-y-1">
          <label htmlFor={inputId} className="block text-base font-medium">
            {t("common.typeToConfirm", { word: typeToConfirm })}
          </label>
          <input
            id={inputId}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            className="min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-3 text-base"
          />
        </div>
      )}
    </Dialog>
  );
}
