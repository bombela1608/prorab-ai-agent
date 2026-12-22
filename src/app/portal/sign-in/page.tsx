import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TERMS_VERSION } from "@/app/terms/version";
import { PortalSignInCompanyDocument } from "@/generated/graphql/portal";
import { portalSignedIn, runPortalOperation } from "@/platform/pages/portal";
import { t } from "@/ui/messages";
import { PortalShell } from "@/ui/portal-shell";
import { customerMetadata } from "../_customer/metadata";
import { PORTAL_HOME_PATH } from "../paths";
import { SignInForm } from "./sign-in-form";

// The sign-in of a customer on the host of their company (PILOT-F6 on PILOT-B7): an email, then the code from the email
// on the same page, or the link of the email, which opens this page with the token in the fragment and one button. A
// new customer also gives a name. Signing in needs JavaScript, because the token of the link is only in the fragment.

export async function generateMetadata(): Promise<Metadata> {
  const { company } = await runPortalOperation(PortalSignInCompanyDocument, {});
  return { ...customerMetadata(t("portal.signIn.pageTitle", { company: company.displayName })), referrer: "no-referrer" };
}

/** Cost: one portal operation for the company. A signed-in customer goes to the first page. */
export default async function PortalSignInPage() {
  if (await portalSignedIn()) redirect(PORTAL_HOME_PATH);
  const { company } = await runPortalOperation(PortalSignInCompanyDocument, {});
  return (
    <PortalShell company={company}>
      <SignInForm termsVersion={TERMS_VERSION} />
    </PortalShell>
  );
}
