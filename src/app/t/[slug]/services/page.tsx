import type { Metadata } from "next";
import { ServicesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { ServicesView } from "./services-view";

export const metadata: Metadata = { title: t("services.title") };

/** The services of the company. Archived ones are hidden unless asked for. Cost: one operation. */
export default async function ServicesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const { search } = await searchParams;
  const context = await requireStaff(slug, "catalog.read");
  const text = typeof search === "string" && search.trim() ? search.trim() : null;
  const first = await runOperation(context, ServicesDocument, { search: text });
  return <ServicesView initial={first.catalogItems} search={text} />;
}
