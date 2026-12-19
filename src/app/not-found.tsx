import Link from "next/link";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";

/** An address that is no page and lies outside a company. It leads to the companies, or to sign-in first (#258). */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center">
      <EmptyState
        title={t("errors.notFound")}
        action={
          <Link href="/account/companies" className="font-medium text-brand underline">
            {t("shell.companies")}
          </Link>
        }
      />
    </main>
  );
}
