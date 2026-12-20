"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS } from "@/modules/identity/rules";
import { postAuth } from "@/ui/data/auth";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { LinkExpired } from "../../link-expired";
import { AFTER_SIGN_IN } from "../../paths";

const schema = z.object({ password: z.string() });
const withPassword = z.object({ password: z.string().min(1, t("errors.required")) });

/**
 * One button: confirms the email, signs in and leads to the company form or the list of companies. The link of a
 * sign-up also asks for the password chosen at that sign-up, so only who chose it can confirm with it.
 */
export function ConfirmEmail({ token, asksPassword, next = AFTER_SIGN_IN }: { token: string; asksPassword: boolean; next?: string }) {
  const [expired, setExpired] = useState(false);
  const submit = useCallback(
    async (values: { password: string }) => {
      const outcome = await postAuth(AUTH_PATHS.verifyEmail, asksPassword ? { token, password: values.password } : { token });
      if (outcome.kind === "refused" && outcome.errors[0]?.reason === "link_invalid") setExpired(true);
      return outcome;
    },
    [token, asksPassword],
  );
  if (expired) return <LinkExpired kind="verify" />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-base text-text-muted">{t(asksPassword ? "account.verify.introPassword" : "account.verify.intro")}</p>
      <Form id="verify-email" schema={asksPassword ? withPassword : schema} defaultValues={{ password: "" }} submit={submit} onSaved={() => window.location.assign(next)} submitLabel={t("account.verify.submit")}>
        {asksPassword && <TextField name="password" label={t("account.verify.password")} type="password" autoComplete="current-password" hint={t("account.verify.passwordHint")} required />}
      </Form>
    </div>
  );
}
