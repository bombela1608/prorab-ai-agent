"use client";

import { useState, type ReactNode } from "react";
import { Button, type ButtonTone } from "./button";
import { ConfirmDialog } from "./confirm-dialog";
import { goToSignIn, newKey } from "./data/client";
import { describeFailure, type Outcome } from "./data/outcome";
import { useReadOnly } from "./data/shell";
import { t } from "./messages";
import { useToast } from "./toast";

export interface ActionButtonProps {
  children: ReactNode;
  /** Sends the change with the key of this attempt. Use useRunChange. */
  run: (key: string) => Promise<Outcome<unknown>>;
  /** Asks first and names the consequence. Needed for deleting and for sending to customers. */
  confirm?: { title: string; consequence: ReactNode; confirmLabel: string; typeToConfirm?: string; destructive?: boolean };
  /** Shown as a toast when the result is not visible on the page. */
  successMessage?: string;
  onDone?: (record: unknown) => void;
  /** Loads the record again after INVALID_TRANSITION, GUARD_FAILED or `version_old`. */
  onReload?: () => void;
  tone?: ButtonTone;
  /** Allowed, but not in this state: disabled with the reason. */
  disabledReason?: string;
  icon?: ReactNode;
  /** At least 48 px high, for pages used on a phone. */
  touch?: boolean;
}

/**
 * Runs a change, such as a workflow event, and handles every answer of the API.
 * Pages do not handle error codes again. See docs/ui/components.md#actionbutton.
 */
export function ActionButton({ children, run, confirm, successMessage, onDone, onReload, tone = "secondary", disabledReason, icon, touch = false }: ActionButtonProps) {
  const toast = useToast();
  const readOnly = useReadOnly();
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState<string | null>(null);

  const go = async () => {
    // One key per attempt, made when the button is pressed. A retry after no connection uses it again.
    const attempt = key ?? newKey();
    setKey(attempt);
    setPending(true);
    let outcome: Outcome<unknown>;
    try {
      outcome = await run(attempt);
    } catch {
      // A run that throws is a fault of ours; the button must not stay busy for ever (#172).
      outcome = { kind: "failed", code: "INTERNAL", message: "", requestId: null };
    }
    setPending(false);
    setAsking(false);
    if (outcome.kind === "ok") {
      setKey(null);
      if (successMessage) toast({ tone: "success", message: successMessage });
      onDone?.(outcome.value);
      return;
    }
    const failure = describeFailure(outcome);
    if (failure.kind === "signIn") return goToSignIn();
    if (failure.kind !== "message" || !failure.retry) setKey(null);
    if (failure.kind === "conflict") {
      toast({ tone: "warning", message: t("errors.conflictTitle") });
      onReload?.();
      return;
    }
    if (failure.kind === "fields") {
      toast({ tone: "danger", message: [...failure.errors.map((error) => error.text), ...(failure.others ?? [])].join(" ") });
      return;
    }
    if (failure.reload) onReload?.();
    const reference = failure.reference ? ` ${t("common.reference", { id: failure.reference })}` : "";
    toast({ tone: "danger", message: `${failure.text}${reference}` });
  };

  return (
    <>
      <Button
        tone={tone}
        icon={icon}
        touch={touch}
        pending={pending && !asking}
        disabledReason={readOnly ? t("errors.readOnly") : disabledReason}
        onClick={() => (confirm ? setAsking(true) : void go())}
      >
        {children}
      </Button>
      {confirm && (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={confirm.title}
          consequence={confirm.consequence}
          confirmLabel={confirm.confirmLabel}
          typeToConfirm={confirm.typeToConfirm}
          destructive={confirm.destructive}
          pending={pending}
          onConfirm={() => void go()}
        />
      )}
    </>
  );
}
