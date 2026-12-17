"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import { z } from "zod";
import { FULL_NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, AUTH_PATHS } from "@/modules/identity/rules";
import { postAuth } from "@/ui/data/auth";
import { CheckboxField, TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "../paths";
import { EMAIL_PARAM } from "../check-email/param";

const schema = z.object({
  fullName: z.string().trim().min(1, t("errors.required")).max(FULL_NAME_MAX_LENGTH, t("errors.too_long")),
  email: z.string().trim().min(1, t("errors.required")).email(t("errors.invalid")),
  password: z.string().min(PASSWORD_MIN_LENGTH, t("errors.password_short")).max(PASSWORD_MAX_LENGTH, t("errors.too_long")),
  terms: z.boolean().refine((value) => value, t("errors.terms_needed")),
});

type Values = z.infer<typeof schema>;

const EMPTY: Values = { fullName: "", email: "", password: "", terms: false };

/** API fields of /auth/sign-up and the fields of this form. */
const FIELDS = { full_name: "fullName", email: "email", password: "password", terms_version: "terms" };

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noopener" className="font-medium text-brand underline">
    {text}
  </a>
);

/** Name, email, password and the terms. Then the page says which mailbox to check. */
export function SignUpForm({ termsVersion }: { termsVersion: string }) {
  const router = useRouter();
  const email = useRef("");
  const submit = useCallback(
    (values: Values) => {
      email.current = values.email.trim();
      return postAuth(AUTH_PATHS.signUp, { full_name: values.fullName.trim(), email: email.current, password: values.password, terms_version: termsVersion }, FIELDS);
    },
    [termsVersion],
  );
  const [before, middle, after] = t("account.signUp.acceptTerms").split(/\{terms\}|\{privacy\}/);

  return (
    <Form
      id="sign-up"
      schema={schema}
      defaultValues={EMPTY}
      submit={submit}
      onSaved={() => router.push(`${ACCOUNT_PATHS.checkEmail}?${EMAIL_PARAM}=${encodeURIComponent(email.current)}`)}
      submitLabel={t("account.signUp.submit")}
    >
      <TextField name="fullName" label={t("account.signUp.fullName")} autoComplete="name" required />
      <TextField name="email" label={t("account.signUp.email")} type="email" autoComplete="username" inputMode="email" required />
      <TextField
        name="password"
        label={t("account.signUp.password")}
        type="password"
        autoComplete="new-password"
        hint={t("account.signUp.passwordHint")}
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
      />
      <CheckboxField
        name="terms"
        plainLabel={t("account.signUp.acceptTermsPlain")}
        label={
          <>
            {before}
            {link("/terms", t("account.signUp.terms"))}
            {middle}
            {link("/privacy", t("account.signUp.privacy"))}
            {after}
          </>
        }
      />
    </Form>
  );
}
