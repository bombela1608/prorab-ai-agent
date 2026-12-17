"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS, RESET_LINK_HOURS } from "@/modules/identity/rules";
import { Callout } from "@/ui/callout";
import { postAuth } from "@/ui/data/auth";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "../paths";

const schema = z.object({ email: z.string().trim().min(1, t("errors.required")).email(t("errors.invalid")) });
type Values = z.infer<typeof schema>;

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const submit = useCallback((values: Values) => postAuth(AUTH_PATHS.forgotPassword, { email: values.email.trim() }), []);
  return (
    <div className="flex flex-col gap-4">
      {sent ? (
        <Callout tone="success" live>
          {t("account.forgot.sent", { hours: RESET_LINK_HOURS })}
        </Callout>
      ) : (
        <Form id="forgot" schema={schema} defaultValues={{ email: "" }} submit={submit} onSaved={() => setSent(true)} submitLabel={t("account.forgot.submit")}>
          <TextField name="email" label={t("account.forgot.email")} type="email" autoComplete="username" inputMode="email" required />
        </Form>
      )}
      <Link href={ACCOUNT_PATHS.signIn} className="self-start font-medium text-brand underline">
        {t("account.forgot.backToSignIn")}
      </Link>
    </div>
  );
}
