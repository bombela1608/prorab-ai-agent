"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import { AUTH_PATHS } from "@/modules/identity/rules";
import { postAuth } from "@/ui/data/auth";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { LinkExpired } from "../../link-expired";
import { AFTER_SIGN_IN } from "../../paths";

const schema = z.object({});

/** One button: confirms the email, signs in and leads to the company form or the list of companies. */
export function ConfirmEmail({ token }: { token: string }) {
  const [expired, setExpired] = useState(false);
  const submit = useCallback(async () => {
    const outcome = await postAuth(AUTH_PATHS.verifyEmail, { token });
    if (outcome.kind === "refused" && outcome.errors[0]?.reason === "link_invalid") setExpired(true);
    return outcome;
  }, [token]);
  if (expired) return <LinkExpired kind="verify" />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-base text-text-muted">{t("account.verify.intro")}</p>
      <Form id="verify-email" schema={schema} defaultValues={{}} submit={submit} onSaved={() => window.location.assign(AFTER_SIGN_IN)} submitLabel={t("account.verify.submit")}>
        {null}
      </Form>
    </div>
  );
}
