"use client";

import { RotateCw } from "lucide-react";
import { Button } from "./button";
import { Callout } from "./callout";
import { t } from "./messages";

export interface ErrorStateProps {
  /** What failed, in plain words. */
  title?: string;
  /** The reference number for support: the request id. */
  reference?: string | null;
  onRetry?: () => void;
}

/** A failed load: what failed, a way to try again, and a reference number. See "States of every screen" in docs/ui/README.md. */
export function ErrorState({ title = t("errors.pageFailed"), reference, onRetry }: ErrorStateProps) {
  return (
    <Callout
      tone="danger"
      live
      title={title}
      action={
        onRetry && (
          <Button onClick={onRetry} icon={<RotateCw aria-hidden size={16} />}>
            {t("common.tryAgain")}
          </Button>
        )
      }
    >
      <p>{t("errors.pageFailedHint")}</p>
      {reference && <p className="mt-1 text-sm text-text-muted">{t("common.reference", { id: reference })}</p>}
    </Callout>
  );
}
