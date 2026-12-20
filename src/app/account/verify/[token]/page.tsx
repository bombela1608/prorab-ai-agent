import type { Metadata } from "next";
import { mockEnabled } from "@/mocks/api";
import { mockVerifyLinkAsksPassword } from "@/mocks/auth";
import { verifyLinkAsksPassword } from "@/modules/identity/sign-in";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { nextOf } from "../../paths";
import { ConfirmEmail } from "./confirm-email";

export const metadata: Metadata = { title: t("account.verify.title") };

/**
 * The page of the link in "Confirm your email". Opening it changes nothing, because mail programs open links to check
 * them; the button confirms the email and signs the person in. The link of a sign-up also asks for the password of that
 * sign-up. Cost: one short transaction that reads the link.
 */
export default async function VerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  // The page the sign-up came from, carried in the link (#169).
  const next = nextOf((await searchParams).next);
  const asksPassword = mockEnabled() ? mockVerifyLinkAsksPassword(token) : await verifyLinkAsksPassword(token);
  return (
    <AuthShell title={t("account.verify.title")}>
      <ConfirmEmail token={token} asksPassword={asksPassword} next={next} />
    </AuthShell>
  );
}
