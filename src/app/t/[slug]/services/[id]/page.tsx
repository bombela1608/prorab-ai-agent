import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ServiceDocument, ShellDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { NEW_SERVICE } from "../service-paths";
import { ServiceForm } from "./service-form";

export const metadata: Metadata = { title: t("services.title") };

/** One service: name, duration, unit and price. Cost: one operation, two for an existing service. */
export default async function ServicePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "catalog.manage");
  const { tenant } = await runOperation(context, ShellDocument, {});
  if (id === NEW_SERVICE) return <ServiceForm service={null} currency={tenant.currency} />;
  const { catalogItem } = await runOperation(context, ServiceDocument, { id });
  if (!catalogItem) notFound();
  return <ServiceForm service={catalogItem} currency={tenant.currency} />;
}
