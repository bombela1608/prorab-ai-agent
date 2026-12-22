import type { Metadata } from "next";
import { CompanyContactDocument, LocationsDocument, NextVisitsDocument, ServiceAreasDocument } from "@/generated/graphql/staff";
import { CONTACT_SETTING, contactOf } from "@/modules/company/contact";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { LOCATION_PARAM, NEW } from "./location-paths";
import { LocationsView } from "./locations-view";
import { DAY_MS } from "@/platform/time/units";

export const metadata: Metadata = { title: t("locations.title") };

/** How far ahead the preview of a new time zone looks for visits. */
const NEXT_VISITS_DAYS = 90;

/**
 * Locations with address, time zone and opening hours, and the phone and email of the company for those who manage it
 * (#243), and the postal codes each location serves for those who manage the catalog (#454). Cost: one operation, one
 * more for the phone and email, one more for the postal codes, one more with the next visits of the chosen location.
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
  const data = await runOperation(context, LocationsDocument, {});
  // The list has archived locations too; they are no longer edited here.
  const locations = data.locations.nodes.filter((location) => !location.archivedAt);
  const wanted = typeof query[LOCATION_PARAM] === "string" ? query[LOCATION_PARAM] : null;
  // With one location there is nothing to choose: it opens at once.
  const selected = wanted === NEW ? null : (locations.find((location) => location.id === wanted) ?? (wanted === null || locations.length === 1 ? locations[0] : undefined));
  const canSchedule = context.session.can("schedule.read");
  const contact = context.session.can("tenant.manage")
    ? contactOf((await runOperation(context, CompanyContactDocument, {})).settings.find((setting) => setting.key === CONTACT_SETTING)?.value)
    : null;
  // Changing the postal codes needs catalog.manage, as serviceAreaSave does; reading them needs catalog.read.
  const areas = context.session.can("catalog.manage") ? (await runOperation(context, ServiceAreasDocument, {})).serviceAreas : null;
  const now = new Date();
  const next =
    selected && canSchedule
      ? await runOperation(context, NextVisitsDocument, {
          locationId: selected.id,
          period: { from: now.toISOString(), to: new Date(now.getTime() + NEXT_VISITS_DAYS * DAY_MS).toISOString() },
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
      areas={areas}
    />
  );
}
