"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/identity/rules";
import { postAuth } from "@/ui/data/auth";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { LinkExpired } from "../../link-expired";
import { AFTER_SIGN_IN } from "../../paths";

const schema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH, t("errors.password_short")).max(PASSWORD_MAX_LENGTH, t("errors.tooLongMax", { max: PASSWORD_MAX_LENGTH })),
    repeat: z.string().min(1, t("errors.required")),
  })
  .refine((values) => values.password === values.repeat, { message: t("errors.passwords_differ"), path: ["repeat"] });

type Values = z.infer<typeof schema>;

/** A new password, typed twice. Saving ends all sessions and signs in on this device. */
export function ResetForm({ token }: { token: string }) {
  const [expired, setExpired] = useState(false);
  const submit = useCallback(
    async (values: Values) => {
      const outcome = await postAuth(AUTH_PATHS.resetPassword, { token, password: values.password });
      if (outcome.kind === "refused" && outcome.errors[0]?.reason === "link_invalid") setExpired(true);
      return outcome;
    },
    [token],
  );
  if (expired) return <LinkExpired kind="reset" />;
  return (
    <Form id="reset" schema={schema} defaultValues={{ password: "", repeat: "" }} submit={submit} onSaved={() => window.location.assign(AFTER_SIGN_IN)} submitLabel={t("account.reset.submit")}>
      <TextField
        name="password"
        label={t("account.reset.password")}
        type="password"
        autoComplete="new-password"
        hint={t("account.signUp.passwordHint")}
        maxLength={PASSWORD_MAX_LENGTH}
        required
      />
      <TextField name="repeat" label={t("account.reset.repeat")} type="password" autoComplete="new-password" required />
      <p className="text-sm text-text-muted">{t("account.reset.signsOut")}</p>
    </Form>
  );
}
