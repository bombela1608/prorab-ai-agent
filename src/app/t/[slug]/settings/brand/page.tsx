import type { Metadata } from "next";
import { BrandDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { BrandView } from "./brand-view";

export const metadata: Metadata = { title: t("brand.title") };

/** The look of the company that customers see on quotes, invoices and the portal (PILOT-F4). Cost: one operation. */
export default async function BrandPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "tenant.manage");
  const { branding } = await runOperation(context, BrandDocument, {});
  // A new logo needs an upload link too, which is file.manage.
  return <BrandView initial={branding} canUpload={context.session.can("file.manage")} />;
}
