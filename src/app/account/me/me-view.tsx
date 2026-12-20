"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import {
  AccountSaveDocument,
  EmailChangeDocument,
  PasswordChangeDocument,
  SessionEndDocument,
  SessionsEndOthersDocument,
  type MyAccountFragment,
} from "@/generated/graphql/account";
import { FULL_NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/identity/rules";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";

const nameSchema = z.object({ fullName: z.string().trim().min(1, t("errors.required")).max(FULL_NAME_MAX_LENGTH, t("errors.tooLongMax", { max: FULL_NAME_MAX_LENGTH })) });
const emailSchema = z.object({ newEmail: z.string().trim().min(1, t("errors.required")).email(t("errors.email")), current: z.string() });
/** A login with a password confirms a new email with it; one without a password leaves the field out. */
const emailWithPasswordSchema = emailSchema.extend({ current: z.string().min(1, t("errors.required")) });
const passwordSchema = z.object({
  current: z.string().min(1, t("errors.required")),
  new: z.string().min(PASSWORD_MIN_LENGTH, t("errors.password_short")).max(PASSWORD_MAX_LENGTH, t("errors.tooLongMax", { max: PASSWORD_MAX_LENGTH })),
});

type Key = { key: string };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-6 first:border-t-0 first:pt-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const lastUsed = (value: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

/** The forms of "My account". Each change shows the account as the server returns it. */
export function MeView({ account: initial }: { account: MyAccountFragment }) {
  const run = useRunChange();
  const toast = useToast();
  const [account, setAccount] = useState(initial);
  const [emailSent, setEmailSent] = useState<string | null>(null);
  const [passwordKey, setPasswordKey] = useState(0);
  const [emailKey, setEmailKey] = useState(0);
  const update = useCallback((saved: unknown) => saved && setAccount(saved as MyAccountFragment), []);

  return (
    <div className="flex flex-col gap-6">
      <Section title={t("account.me.nameSection")}>
        <Form
          id="me-name"
          schema={nameSchema}
          defaultValues={{ fullName: account.fullName }}
          submit={(values, attempt: Key) => run(AccountSaveDocument, { fullName: values.fullName.trim() }, "accountSave", attempt.key)}
          onSaved={(saved) => {
            update(saved);
            toast({ tone: "success", message: t("account.me.nameSaved") });
          }}
          submitLabel={t("account.me.saveName")}
        >
          <TextField name="fullName" label={t("account.me.fullName")} autoComplete="name" required />
        </Form>
      </Section>

      <Section title={t("account.me.emailSection")}>
        {emailSent && (
          <Callout tone="success" live>
            {t("account.me.emailSent", { email: emailSent })}
          </Callout>
        )}
        <Form
          key={emailKey}
          id="me-email"
          schema={account.hasPassword ? emailWithPasswordSchema : emailSchema}
          defaultValues={{ newEmail: account.email, current: "" }}
          submit={(values, attempt: Key) => {
            const newEmail = values.newEmail.trim();
            return run(EmailChangeDocument, { newEmail, current: account.hasPassword ? values.current : null }, "emailChange", attempt.key).then((outcome) => {
              if (outcome.kind === "ok") setEmailSent(newEmail);
              return outcome;
            });
          }}
          onSaved={(saved) => {
            update(saved);
            // Empties the password field, so the password does not stay on the page.
            setEmailKey((value) => value + 1);
          }}
          submitLabel={t("account.me.changeEmail")}
        >
          <TextField name="newEmail" label={t("account.me.email")} type="email" autoComplete="email" inputMode="email" required />
          {account.hasPassword && (
            <TextField name="current" label={t("account.me.current")} type="password" autoComplete="current-password" hint={t("account.me.emailPasswordHint")} required />
          )}
        </Form>
      </Section>

      <Section title={t("account.me.passwordSection")}>
        <Form
          key={passwordKey}
          id="me-password"
          schema={passwordSchema}
          defaultValues={{ current: "", new: "" }}
          submit={(values, attempt: Key) => run(PasswordChangeDocument, { current: values.current, new: values.new }, "passwordChange", attempt.key)}
          onSaved={(saved) => {
            update(saved);
            // Empties the fields, so the password does not stay on the page.
            setPasswordKey((value) => value + 1);
            toast({ tone: "success", message: t("account.me.passwordChanged") });
          }}
          submitLabel={t("account.me.changePassword")}
        >
          {/* Lets password managers save the new password for the right login. */}
          <input type="email" name="username" autoComplete="username" value={account.email} readOnly hidden />
          <TextField name="current" label={t("account.me.current")} type="password" autoComplete="current-password" required />
          <TextField name="new" label={t("account.me.new")} type="password" autoComplete="new-password" hint={t("account.me.newHint")} maxLength={PASSWORD_MAX_LENGTH} required />
          <p className="text-sm text-text-muted">{t("account.me.signsOut")}</p>
        </Form>
      </Section>

      <Section title={t("account.me.devices")}>
        <table className="w-full text-left text-base">
          <thead className="text-sm text-text-muted">
            <tr>
              <th scope="col" className="py-2 font-medium">
                {t("account.me.device")}
              </th>
              <th scope="col" className="py-2 font-medium">
                {t("account.me.lastUsed")}
              </th>
              <th scope="col" className="py-2">
                <span className="sr-only">{t("common.moreActions")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {account.sessions.map((session) => (
              <tr key={session.id}>
                <td className="py-2">{session.device}</td>
                <td className="py-2 text-text-muted">{session.current ? t("account.me.thisDevice") : lastUsed(session.lastSeenAt)}</td>
                <td className="py-2 text-right">
                  {!session.current && (
                    <ActionButton
                      tone="quiet"
                      run={(key) => run(SessionEndDocument, { id: session.id }, "sessionEnd", key)}
                      onDone={update}
                      successMessage={t("account.me.signedOut")}
                    >
                      {t("account.me.signOut")}
                    </ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {account.sessions.some((session) => !session.current) && (
          <div>
            <ActionButton
              run={(key) => run(SessionsEndOthersDocument, {}, "sessionsEndOthers", key)}
              onDone={update}
              successMessage={t("account.me.othersSignedOut")}
            >
              {t("account.me.signOutOthers")}
            </ActionButton>
          </div>
        )}
      </Section>
    </div>
  );
}
