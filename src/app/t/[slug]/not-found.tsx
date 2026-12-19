"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";

const LINK = "font-medium text-brand underline";

/**
 * An unknown address, a page without permission, and a record of others all look the same. It shows in the frame of the
 * company, with the menu, and leads back to the dashboard (#258). A client component, as a not-found page gets no params.
 */
export default function CompanyNotFound() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <EmptyState
      title={t("errors.notFound")}
      action={
        <span className="inline-flex flex-wrap justify-center gap-4">
          <Link href={`/t/${encodeURIComponent(slug)}`} className={LINK}>
            {t("errors.backToDashboard")}
          </Link>
          <Link href="/account/companies" className={LINK}>
            {t("shell.companies")}
          </Link>
        </span>
      }
    />
  );
}
