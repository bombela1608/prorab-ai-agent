"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS } from "@/modules/identity/rules";
import { Callout } from "@/ui/callout";
import { postAuth } from "@/ui/data/auth";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "./paths";

const schema = z.object({ email: z.string().trim().min(1, t("errors.required")).email(t("errors.email")) });
type Values = z.infer<typeof schema>;

/**
 * A used or expired link: what happened, and a new one. A link to confirm an email is sent again here;
 * a link for a new password is asked for again on /account/forgot.
 */
export function LinkExpired({ kind }: { kind: "verify" | "reset" }) {
  const [sent, setSent] = useState(false);
  const submit = useCallback((values: Values) => postAuth(AUTH_PATHS.resendVerification, { email: values.email.trim() }), []);
  return (
    <div className="flex flex-col gap-4 text-base">
      <h2 className="text-xl font-semibold">{t("account.expired.title")}</h2>
      <p className="text-text-muted">{t("account.expired.intro")}</p>
      {kind === "reset" ? (
        <Link href={ACCOUNT_PATHS.forgot} className="self-start font-medium text-brand underline">
          {t("account.expired.sendNew")}
        </Link>
      ) : sent ? (
        <Callout tone="success" live>
          {t("account.expired.sent")}
        </Callout>
      ) : (
        <Form id="link-expired" schema={schema} defaultValues={{ email: "" }} submit={submit} onSaved={() => setSent(true)} submitLabel={t("account.expired.sendNew")}>
          <TextField name="email" label={t("account.expired.email")} type="email" autoComplete="username" inputMode="email" required />
        </Form>
      )}
      {/* A new link is sent only to a login that waits for confirmation, not for a change of email (#169). */}
      {kind === "verify" && <p className="text-text-muted">{t("account.expired.changeHint")}</p>}
      <Link href={ACCOUNT_PATHS.signIn} className="self-start font-medium text-brand underline">
        {t("account.expired.backToSignIn")}
      </Link>
    </div>
  );
}
