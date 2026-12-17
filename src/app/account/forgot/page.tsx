import type { Metadata } from "next";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: t("account.forgot.title") };

/** Asks for a link to set a new password. The answer is the same for known and unknown emails. */
export default function ForgotPage() {
  return (
    <AuthShell title={t("account.forgot.title")}>
      <ForgotForm />
    </AuthShell>
  );
}
