"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { z } from "zod";
import { InvitationAcceptDocument, type InvitationQuery } from "@/generated/graphql/account";
import { AUTH_PATHS, FULL_NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/identity/rules";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { postAuth } from "@/ui/data/auth";
import { newKey, useRunChange } from "@/ui/data/client";
import type { Outcome } from "@/ui/data/outcome";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { useInBrowser } from "@/ui/places";
import { EMAIL_PARAM } from "../../check-email/param";
import { ACCOUNT_PATHS, companyHref } from "../../paths";
import { TermsField } from "../../terms-field";

type Invitation = NonNullable<InvitationQuery["invitation"]>;

const newLogin = z.object({
  fullName: z.string().trim().min(1, t("errors.required")).max(FULL_NAME_MAX_LENGTH, t("errors.tooLongMax", { max: FULL_NAME_MAX_LENGTH })),
  email: z.string(),
  password: z.string().min(PASSWORD_MIN_LENGTH, t("errors.password_short")).max(PASSWORD_MAX_LENGTH, t("errors.tooLongMax", { max: PASSWORD_MAX_LENGTH })),
  terms: z.boolean().refine((value) => value, t("errors.terms_needed")),
});
type NewLogin = z.infer<typeof newLogin>;

/** API fields of /auth/sign-up and the fields of this form. */
const FIELDS = { full_name: "fullName", password: "password", terms_version: "terms" };

const join = z.object({});

/** The last day of the invitation. Dates come from Intl, so it shows once the page runs in the browser. */
function Until({ expiresAt }: { expiresAt: string }) {
  const inBrowser = useInBrowser();
  if (!inBrowser) return null;
  const date = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(expiresAt));
  return <Callout tone="info">{t("account.invite.until", { date })}</Callout>;
}

/**
 * Joining a company from its invitation. Without a login: one form makes the login and joins. With the invited login:
 * one button. With another login: sign out first. Then the company opens.
 */
export function JoinCompany({
  token,
  invitation,
  loginEmail,
  termsVersion,
  signInHref,
}: {
  token: string;
  invitation: Invitation;
  loginEmail: string | null;
  termsVersion: string;
  signInHref: string;
}) {
  const run = useRunChange();
  const router = useRouter();
  const [acceptFailed, setAcceptFailed] = useState(false);
  // After sign-up the person is signed in as the invited email. If joining then fails, the page offers the one button
  // to join: signing up again would find the login and only send an "already registered" email.
  const [signedUpAs, setSignedUpAs] = useState<string | null>(null);
  const login = loginEmail ?? signedUpAs;

  const accept = useCallback(
    async (key: string): Promise<Outcome<unknown>> => {
      const outcome = await run(InvitationAcceptDocument, { token }, "invitationAccept", key);
      if (outcome.kind === "ok") window.location.assign(companyHref((outcome.value as { tenantSlug: string }).tenantSlug));
      return outcome;
    },
    [run, token],
  );

  const createAndJoin = useCallback(
    async (values: NewLogin): Promise<Outcome<unknown>> => {
      const signedUp = await postAuth(AUTH_PATHS.signUp, { full_name: values.fullName.trim(), email: invitation.email, password: values.password, terms_version: termsVersion, invitation_token: token }, FIELDS);
      if (signedUp.kind !== "ok") return signedUp;
      // Not signed in: the email has a login already, or the invitation ended while the form was open. The server sent
      // an email either way ("already registered" or a link to confirm), so the page says which mailbox to check (#169).
      if (signedUp.value !== "signed_in") {
        router.push(`${ACCOUNT_PATHS.checkEmail}?${EMAIL_PARAM}=${encodeURIComponent(invitation.email)}`);
        return signedUp;
      }
      const joined = await accept(newKey());
      if (joined.kind !== "ok") {
        setAcceptFailed(true);
        setSignedUpAs(invitation.email);
      }
      return joined;
    },
    [accept, invitation.email, router, termsVersion, token],
  );

  const intro = <p className="text-base text-text-muted">{t("account.invite.intro", { company: invitation.tenantName, role: invitation.roleName, email: invitation.email })}</p>;

  if (login && login !== invitation.email) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        <Callout tone="warning">{t("account.invite.otherLogin", { email: login, invited: invitation.email })}</Callout>
        <div className="self-start">
          <ActionButton
            tone="primary"
            run={async () => {
              // Offline or refused, the page stays and says why; only a sign-out that worked reloads (#169).
              const outcome = await postAuth(AUTH_PATHS.signOut, {});
              if (outcome.kind === "ok") window.location.reload();
              return outcome;
            }}
          >
            {t("account.invite.switch")}
          </ActionButton>
        </div>
        <Until expiresAt={invitation.expiresAt} />
      </div>
    );
  }

  if (login) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        {acceptFailed && <Callout tone="danger">{t("errors.internal")}</Callout>}
        <Form id="join" schema={join} defaultValues={{}} submit={(_values, attempt) => accept(attempt.key)} submitLabel={t("account.invite.join", { company: invitation.tenantName })}>
          {null}
        </Form>
        <Until expiresAt={invitation.expiresAt} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {intro}
      {acceptFailed && <Callout tone="danger">{t("errors.internal")}</Callout>}
      <Form
        id="invite-sign-up"
        schema={newLogin}
        defaultValues={{ fullName: "", email: invitation.email, password: "", terms: false }}
        submit={createAndJoin}
        submitLabel={t("account.invite.create")}
      >
        <TextField name="fullName" label={t("account.invite.fullName")} autoComplete="name" required />
        <TextField name="email" label={t("account.invite.email")} type="email" autoComplete="username" readOnly />
        <TextField name="password" label={t("account.invite.password")} type="password" autoComplete="new-password" hint={t("account.signUp.passwordHint")} required />
        <TermsField />
      </Form>
      <Link href={signInHref} className="self-start font-medium text-brand underline">
        {t("account.invite.haveLogin")}
      </Link>
      <Until expiresAt={invitation.expiresAt} />
    </div>
  );
}
