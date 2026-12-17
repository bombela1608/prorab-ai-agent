import type { Metadata } from "next";
import Link from "next/link";
import { MyAccountDocument } from "@/generated/graphql/account";
import { requireAccount, runOperation } from "@/platform/pages";
import { AuthShell } from "@/ui/auth-shell";
import { AccountGraphQLProvider } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS } from "../paths";
import { MeView } from "./me-view";

export const metadata: Metadata = { title: t("account.me.title") };

/**
 * Name, email, password and signed-in devices of the login.
 * Cost: one operation, `MyAccount`.
 */
export default async function MePage() {
  const context = await requireAccount();
  const { account } = await runOperation(context, MyAccountDocument, {}, { surface: "account" });
  return (
    <AuthShell title={t("account.me.title")}>
      <Link href={ACCOUNT_PATHS.companies} className="mb-6 inline-block font-medium text-brand underline">
        {t("account.me.back")}
      </Link>
      <AccountGraphQLProvider>
        <MeView account={account} />
      </AccountGraphQLProvider>
    </AuthShell>
  );
}
