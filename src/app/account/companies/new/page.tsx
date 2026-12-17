import type { Metadata } from "next";
import Link from "next/link";
import { requireAccount } from "@/platform/pages";
import { signUpCode } from "@/platform/config";
import { AuthShell } from "@/ui/auth-shell";
import { AccountGraphQLProvider } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { TERMS_VERSION } from "../../../terms/version";
import { ACCOUNT_PATHS } from "../../paths";
import { CompanyForm } from "./company-form";

export const metadata: Metadata = { title: t("account.newCompany.title") };

/** The second short form: the company. While sign-up is closed it also asks for the invitation code. */
export default async function NewCompanyPage() {
  await requireAccount();
  // The page learns only whether a code is needed, never the code.
  const codeNeeded = signUpCode() !== undefined;
  return (
    <AuthShell title={t("account.newCompany.title")}>
      <AccountGraphQLProvider>
        <CompanyForm codeNeeded={codeNeeded} termsVersion={TERMS_VERSION} />
      </AccountGraphQLProvider>
      <Link href={ACCOUNT_PATHS.companies} className="mt-6 inline-block font-medium text-brand underline">
        {t("account.newCompany.back")}
      </Link>
    </AuthShell>
  );
}
