import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ServiceDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { NEW_SERVICE } from "../service-paths";
import { ServiceForm } from "./service-form";

export const metadata: Metadata = { title: t("services.title") };

/** One service: name, duration, unit, price, where it is done and the skills it needs. Cost: one operation. */
export default async function ServicePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "catalog.manage");
  const existing = id !== NEW_SERVICE;
  const { catalogItem, tenant, skills } = await runOperation(context, ServiceDocument, { id, existing });
  if (!existing) return <ServiceForm service={null} currency={tenant.currency} skills={skills} />;
  // Only services are edited here: saving another kind of item would turn it into a service (#167).
  if (!catalogItem || catalogItem.kind !== "SERVICE") notFound();
  return <ServiceForm service={catalogItem} currency={tenant.currency} skills={skills} />;
}
