import Link from "next/link";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";

/** An unknown address, a page without permission, and a record of others all look the same. */
export default function CompanyNotFound() {
  return (
    <EmptyState
      title={t("errors.notFound")}
      action={
        <Link href="/account/companies" className="font-medium text-brand underline">
          {t("shell.companies")}
        </Link>
      }
    />
  );
}
