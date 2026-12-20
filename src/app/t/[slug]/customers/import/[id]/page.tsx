import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ImportJobDocument } from "@/generated/graphql/staff";
import { isUuid } from "@/platform/ids";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { ImportProgress } from "../import-progress";

export const metadata: Metadata = { title: t("customers.import.title") };

/**
 * One import of customers (PILOT-F7): its progress while it runs, then the imported, known and refused rows and the
 * report. Cost: one operation, `ImportJob`; the page asks again every IMPORT_POLL_MS until the import has finished.
 */
export default async function CustomerImportJobPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "customer.read");
  if (!isUuid(id)) notFound();
  const data = await runOperation(context, ImportJobDocument, { id });
  if (!data.importJob) notFound();
  return (
    <>
      <PageHeader title={t("customers.import.title")} />
      <ImportProgress initial={data.importJob} />
    </>
  );
}
