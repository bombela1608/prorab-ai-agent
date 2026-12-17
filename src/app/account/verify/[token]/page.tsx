import type { Metadata } from "next";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { ConfirmEmail } from "./confirm-email";

export const metadata: Metadata = { title: t("account.verify.title") };

/**
 * The page of the link in "Confirm your email". Opening it changes nothing, because mail programs open links to check
 * them; the button confirms the email and signs the person in.
 */
export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AuthShell title={t("account.verify.title")}>
      <ConfirmEmail token={token} />
    </AuthShell>
  );
}
