"use client";

import { useEffect, useState } from "react";
import { AUTH_PATHS, RESEND_WAIT_SECONDS } from "@/modules/identity/rules";
import { ActionButton } from "@/ui/action-button";
import { postAuth } from "@/ui/data/auth";
import { t } from "@/ui/messages";
import { SECOND_MS } from "@/platform/time/units";

/** Sends the link again, after RESEND_WAIT_SECONDS since the page opened or since the last link. */
export function ResendButton({ email }: { email: string }) {
  const [left, setLeft] = useState(RESEND_WAIT_SECONDS);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((value) => value - 1), SECOND_MS);
    return () => clearTimeout(timer);
  }, [left]);

  return (
    <div className="flex flex-col items-start gap-2">
      <ActionButton
        disabledReason={left > 0 ? t("account.checkEmail.resendIn", { seconds: left }) : undefined}
        run={async () => {
          const outcome = await postAuth(AUTH_PATHS.resendVerification, { email });
          if (outcome.kind === "ok") {
            setSent(true);
            setLeft(RESEND_WAIT_SECONDS);
          }
          return outcome;
        }}
      >
        {left > 0 ? t("account.checkEmail.resendIn", { seconds: left }) : t("account.checkEmail.resend")}
      </ActionButton>
      {sent && (
        <p role="status" className="text-sm text-text-muted">
          {t("account.checkEmail.resent")}
        </p>
      )}
    </div>
  );
}
