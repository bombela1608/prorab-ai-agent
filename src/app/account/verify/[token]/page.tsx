import type { Metadata } from "next";
import { mockEnabled } from "@/mocks/api";
import { mockVerifyLinkAsksPassword } from "@/mocks/auth";
import { verifyLinkAsksPassword } from "@/modules/identity/sign-in";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { ConfirmEmail } from "./confirm-email";

export const metadata: Metadata = { title: t("account.verify.title") };

/**
 * The page of the link in "Confirm your email". Opening it changes nothing, because mail programs open links to check
 * them; the button confirms the email and signs the person in. The link of a sign-up also asks for the password of that
 * sign-up. Cost: one short transaction that reads the link.
 */
export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const asksPassword = mockEnabled() ? mockVerifyLinkAsksPassword(token) : await verifyLinkAsksPassword(token);
  return (
    <AuthShell title={t("account.verify.title")}>
      <ConfirmEmail token={token} asksPassword={asksPassword} />
    </AuthShell>
  );
}
