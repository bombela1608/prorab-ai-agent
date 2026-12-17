import type { Metadata } from "next";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: t("account.reset.title") };

/** The page of the link in "Set a new password". */
export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AuthShell title={t("account.reset.title")}>
      <ResetForm token={token} />
    </AuthShell>
  );
}
