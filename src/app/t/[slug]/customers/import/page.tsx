import type { Metadata } from "next";
import { ImportSettingDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: t("customers.import.title") };

/**
 * The import of customers from a CSV file (PILOT-F7). Needs customer.manage; the server also asks for the range "all"
 * when the import starts. Cost: one operation, `ImportSetting`; the file is read in the browser.
 */
export default async function CustomerImportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "customer.manage");
  const setting = await runOperation(context, ImportSettingDocument, {});
  return (
    <>
      <PageHeader title={t("customers.import.title")} />
      <ImportView country={setting.tenant.country} />
    </>
  );
}
