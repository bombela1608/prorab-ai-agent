import type { Metadata } from "next";
import { CompanyContactDocument, LocationsDocument, NextVisitsDocument, ShellDocument } from "@/generated/graphql/staff";
import { CONTACT_SETTING, contactOf } from "@/modules/company/contact";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { LOCATION_PARAM, NEW } from "./location-paths";
import { LocationsView } from "./locations-view";

export const metadata: Metadata = { title: t("locations.title") };

/** How far ahead the preview of a new time zone looks for visits. */
const NEXT_VISITS_DAYS = 90;
const MS_PER_DAY = 86_400_000;

/**
 * Locations with address, time zone and opening hours, and the phone and email of the company for those who manage it
 * (#243). Cost: two operations, one more for the phone and email, one more with the next visits of the chosen location.
 */
export default async function LocationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "location.manage");
  const [data, shell] = await Promise.all([runOperation(context, LocationsDocument, {}), runOperation(context, ShellDocument, {})]);
  // The list has archived locations too; they are no longer edited here.
  const locations = data.locations.nodes.filter((location) => !location.archivedAt);
  const wanted = typeof query[LOCATION_PARAM] === "string" ? query[LOCATION_PARAM] : null;
  // With one location there is nothing to choose: it opens at once.
  const selected = wanted === NEW ? null : (locations.find((location) => location.id === wanted) ?? (wanted === null || locations.length === 1 ? locations[0] : undefined));
  const canSchedule = shell.me.role.permissions.some((entry) => entry.permission === "schedule.read");
  const contact = context.session.can("tenant.manage")
    ? contactOf((await runOperation(context, CompanyContactDocument, {})).settings.find((setting) => setting.key === CONTACT_SETTING)?.value)
    : null;
  const now = new Date();
  const next =
    selected && canSchedule
      ? await runOperation(context, NextVisitsDocument, {
          locationId: selected.id,
          period: { from: now.toISOString(), to: new Date(now.getTime() + NEXT_VISITS_DAYS * MS_PER_DAY).toISOString() },
        })
      : null;

  return (
    <LocationsView
      locations={locations}
      selected={selected ?? null}
      creating={wanted === NEW}
      chosen={wanted !== null || locations.length === 1}
      country={data.tenant.country}
      zone={data.tenant.timeZone}
      nextVisits={next?.appointments.nodes.map((visit) => visit.startsAt) ?? []}
      contact={contact}
    />
  );
}
