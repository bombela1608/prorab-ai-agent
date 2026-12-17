import type { Metadata } from "next";
import Link from "next/link";
import { InvitationDocument, InvitationLoginDocument } from "@/generated/graphql/account";
import { currentAccount, runOperation, runPublicOperation } from "@/platform/pages";
import { AuthShell } from "@/ui/auth-shell";
import { AccountGraphQLProvider } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { TERMS_VERSION } from "../../../terms/version";
import { ACCOUNT_PATHS, withNext } from "../../paths";
import { JoinCompany } from "./join-company";

export const metadata: Metadata = { title: t("account.invite.titlePlain") };

/**
 * The page of the link in an invitation: company, role and email. A person without a login makes one here and joins in
 * the same step; a signed-in login with the invited email joins with one button; another login can sign out first.
 * Cost: `Invitation`, and `InvitationLogin` when someone is signed in.
 */
export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { invitation } = await runPublicOperation(InvitationDocument, { token });
  if (!invitation) {
    return (
      <AuthShell title={t("account.invite.expiredTitle")}>
        <div className="flex flex-col gap-4 text-base">
          <p className="text-text-muted">{t("account.invite.expiredIntro")}</p>
          <Link href={ACCOUNT_PATHS.signIn} className="self-start font-medium text-brand underline">
            {t("account.invite.backToSignIn")}
          </Link>
        </div>
      </AuthShell>
    );
  }
  const signedIn = await currentAccount();
  const login = signedIn ? (await runOperation(signedIn, InvitationLoginDocument, {}, { surface: "account" })).account : null;
  const here = `/account/invite/${encodeURIComponent(token)}`;
  return (
    <AuthShell title={t("account.invite.title", { company: invitation.tenantName })}>
      <AccountGraphQLProvider>
        <JoinCompany token={token} invitation={invitation} loginEmail={login?.email ?? null} termsVersion={TERMS_VERSION} signInHref={withNext(ACCOUNT_PATHS.signIn, here)} />
      </AccountGraphQLProvider>
    </AuthShell>
  );
}
