import type { Metadata } from "next";
import { ServicesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { ARCHIVED_PARAM } from "./service-paths";
import { ServicesView } from "./services-view";

export const metadata: Metadata = { title: t("services.title") };

/** The services of the company. Archived ones are loaded only when asked for. Cost: one operation. */
export default async function ServicesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const { search, [ARCHIVED_PARAM]: archived } = await searchParams;
  const context = await requireStaff(slug, "catalog.read");
  const text = typeof search === "string" && search.trim() ? search.trim() : null;
  // Without the parameter only services in use are loaded; with it, archived ones too.
  const showArchived = archived === "1";
  const first = await runOperation(context, ServicesDocument, { search: text, archived: showArchived ? null : false });
  return <ServicesView initial={first.catalogItems} archivedCount={first.archivedServices.totalCount ?? 0} search={text} showArchived={showArchived} />;
}
