import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/platform/pages";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { TERMS_VERSION } from "../../terms/version";
import { ACCOUNT_PATHS, nextOf, withNext } from "../paths";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: t("account.signUp.title") };

/** The first of two short forms: the login. The company follows after the email is confirmed. */
export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = nextOf((await searchParams).next);
  if (await currentAccount()) redirect(next);
  return (
    <AuthShell title={t("account.signUp.title")}>
      <SignUpForm termsVersion={TERMS_VERSION} next={next} />
      <p className="mt-6 text-base text-text-muted">
        {t("account.signUp.haveLogin")}{" "}
        <Link href={withNext(ACCOUNT_PATHS.signIn, next)} className="font-medium text-brand underline">
          {t("account.signUp.signIn")}
        </Link>
      </p>
    </AuthShell>
  );
}
