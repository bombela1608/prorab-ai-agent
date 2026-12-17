import Link from "next/link";
import { notFound } from "next/navigation";
import { mockEnabled } from "@/mocks/api";
import { authState, type MailKind } from "@/mocks/auth";
import { AuthShell } from "@/ui/auth-shell";
import { t, type MessageKey } from "@/ui/messages";

export const dynamic = "force-dynamic";

/** The emails the mock API would send, newest first, with their links. Exists only with MOCK_API=1. */
export default function MockMailbox() {
  if (!mockEnabled()) notFound();
  const mails = authState().mailbox;
  return (
    <AuthShell title={t("mock.mailbox.title")}>
      <p className="mb-4 text-base text-text-muted">{t("mock.mailbox.intro")}</p>
      {mails.length === 0 ? (
        <p className="text-base">{t("mock.mailbox.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {mails.map((mail) => (
            <li key={mail.id} className="flex flex-col gap-1 px-4 py-3">
              <span className="font-medium">{t(`mock.mailbox.kinds.${mail.kind satisfies MailKind}` as MessageKey)}</span>
              <span className="text-sm text-text-muted">
                {t("mock.mailbox.to")}: {mail.to}
              </span>
              {mail.link && (
                <Link href={mail.link} className="self-start font-medium text-brand underline">
                  {t("mock.mailbox.open")}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </AuthShell>
  );
}
