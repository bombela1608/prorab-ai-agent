import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { demoEnabled } from "@/app/demo/enabled";
import { DEMO_ENDED_HREF, DEMO_PATH, isDemoCompanyPage } from "@/app/demo/paths";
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

/**
 * Sign-in with email and password. A signed-in person goes on at once. A page of the demo company that asks for sign-in
 * means that a demo session has ended, so the visitor gets /demo with the offer to start again (PILOT-F10).
 */
export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = nextOf((await searchParams).next);
  if (await currentAccount()) redirect(next);
  if (isDemoCompanyPage(next)) redirect(DEMO_ENDED_HREF);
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
      {demoEnabled(await headers()) && (
        <p className="mt-2 text-base text-text-muted">
          {t("demo.start.signInQuestion")}{" "}
          <Link href={DEMO_PATH} className="font-medium text-brand underline">
            {t("demo.start.signInLink")}
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
