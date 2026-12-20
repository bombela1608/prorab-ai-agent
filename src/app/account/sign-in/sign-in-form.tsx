"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS } from "@/modules/identity/rules";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { postAuth, type AuthValue } from "@/ui/data/auth";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "../paths";

const schema = z.object({
  email: z.string().trim().min(1, t("errors.required")).email(t("errors.email")),
  password: z.string().min(1, t("errors.required")),
});

type Values = z.infer<typeof schema>;

const EMPTY: Values = { email: "", password: "" };

/** The form of sign-in. An unconfirmed email gets the offer of a new link. */
export function SignInForm({ next }: { next: string }) {
  const [unverified, setUnverified] = useState<string | null>(null);
  // The address the new link went to: another unconfirmed email signing in has not been sent one (#169).
  const [resentTo, setResentTo] = useState<string | null>(null);
  const resent = unverified !== null && resentTo === unverified;
  const submit = useCallback(async (values: Values) => {
    const outcome = await postAuth(AUTH_PATHS.signIn, { email: values.email.trim(), password: values.password });
    if (outcome.kind === "ok" && outcome.value === "email_unverified") setUnverified(values.email.trim());
    return outcome;
  }, []);
  const onSaved = useCallback(
    (status: unknown) => {
      if ((status as AuthValue) === "signed_in") window.location.assign(next);
    },
    [next],
  );

  return (
    <div className="flex flex-col gap-4">
      {unverified && (
        <Callout
          tone="warning"
          live
          action={
            resent ? undefined : (
              <ActionButton
                run={async () => {
                  const outcome = await postAuth(AUTH_PATHS.resendVerification, { email: unverified });
                  if (outcome.kind === "ok") setResentTo(unverified);
                  return outcome;
                }}
              >
                {t("account.signIn.resend")}
              </ActionButton>
            )
          }
        >
          <p>{resent ? t("account.signIn.resent", { email: unverified }) : t("account.signIn.unverified")}</p>
        </Callout>
      )}
      <Form id="sign-in" schema={schema} defaultValues={EMPTY} submit={submit} onSaved={onSaved} submitLabel={t("account.signIn.submit")}>
        <TextField name="email" label={t("account.signIn.email")} type="email" autoComplete="username" inputMode="email" required />
        <TextField name="password" label={t("account.signIn.password")} type="password" autoComplete="current-password" required />
        <Link href={ACCOUNT_PATHS.forgot} className="self-start font-medium text-brand underline">
          {t("account.signIn.forgot")}
        </Link>
      </Form>
    </div>
  );
}
