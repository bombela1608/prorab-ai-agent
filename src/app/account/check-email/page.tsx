import type { Metadata } from "next";
import Link from "next/link";
import { mockEnabled } from "@/mocks/api";
import { VERIFY_LINK_HOURS } from "@/modules/identity/rules";
import { AuthShell } from "@/ui/auth-shell";
import { Callout } from "@/ui/callout";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "../paths";
import { EMAIL_PARAM } from "./param";
import { ResendButton } from "./resend-button";

export const metadata: Metadata = { title: t("account.checkEmail.title") };

/** After sign-up: which mailbox to check, and a new link after a wait. */
export default async function CheckEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const value = (await searchParams)[EMAIL_PARAM];
  const email = typeof value === "string" ? value.trim() : "";
  return (
    <AuthShell title={t("account.checkEmail.title")}>
      <div className="flex flex-col gap-4 text-base">
        <p>{email ? t("account.checkEmail.sent", { email, hours: VERIFY_LINK_HOURS }) : t("account.checkEmail.sentNoEmail", { hours: VERIFY_LINK_HOURS })}</p>
        <p className="text-text-muted">{t("account.checkEmail.spam")}</p>
        {mockEnabled() && (
          <Callout>
            <Link href="/mock/mailbox" className="font-medium text-brand underline">
              {t("account.checkEmail.mockMailbox")}
            </Link>
          </Callout>
        )}
        {email && <ResendButton email={email} />}
        <p className="text-text-muted">
          {t("account.checkEmail.wrongAddress")}{" "}
          <Link href={ACCOUNT_PATHS.signUp} className="font-medium text-brand underline">
            {t("account.checkEmail.startAgain")}
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
