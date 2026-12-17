import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { mockEnabled } from "@/mocks/api";
import { MOCK_PASSWORD } from "@/mocks/auth";
import { MOCK_ACCOUNT } from "@/mocks/fixtures";
import { currentAccount } from "@/platform/pages";
import { AuthShell } from "@/ui/auth-shell";
import { Callout } from "@/ui/callout";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS, nextOf, withNext } from "../paths";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: t("account.signIn.title") };

/** Sign-in with email and password. A signed-in person goes on at once. */
export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = nextOf((await searchParams).next);
  if (await currentAccount()) redirect(next);
  return (
    <AuthShell title={t("account.signIn.title")}>
      {mockEnabled() && (
        <Callout className="mb-4">
          {t("account.signIn.mockHint", { email: MOCK_ACCOUNT.email, password: MOCK_PASSWORD })}{" "}
          <Link href={`/mock/sign-in?next=${encodeURIComponent(next)}`} className="font-medium text-brand underline">
            {t("account.signIn.mockRoles")}
          </Link>
        </Callout>
      )}
      <SignInForm next={next} />
      <p className="mt-6 text-base text-text-muted">
        {t("account.signIn.noCompany")}{" "}
        <Link href={withNext(ACCOUNT_PATHS.signUp, next)} className="font-medium text-brand underline">
          {t("account.signIn.createOne")}
        </Link>
      </p>
    </AuthShell>
  );
}
