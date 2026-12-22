"use client";

import { MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { LocationFieldsFragment } from "@/generated/graphql/staff";
import type { CompanyContact } from "@/modules/company/contact";
import { Callout } from "@/ui/callout";
import { cn } from "@/ui/cn";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { SplitView } from "@/ui/split-view";
import { BackToStart } from "../../back-to-start";
import { ContactForm } from "./contact-form";
import { LocationForm } from "./location-form";
import { LOCATION_PARAM, NEW } from "./location-paths";
import type { AreaRow } from "./postal-codes";
import { ServiceAreaPanel } from "./service-area-panel";


function place(location: LocationFieldsFragment): string {
  return location.address ? `${location.address.city} · ${location.timeZone.replaceAll("_", " ")}` : t("locations.noAddress");
}

/** The list of locations and the form of the chosen one, side by side. */
export function LocationsView({
  locations,
  selected,
  creating,
  chosen,
  country,
  zone,
  nextVisits,
  contact,
  areas,
}: {
  locations: LocationFieldsFragment[];
  selected: LocationFieldsFragment | null;
  creating: boolean;
  chosen: boolean;
  country: string;
  zone: string;
  nextVisits: string[];
  /** The phone and email of the company; null without the permission to change them. */
  contact: CompanyContact | null;
  /** The postal codes of all locations; null without the permission to change them. */
  areas: readonly AreaRow[] | null;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const hrefOf = (value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(LOCATION_PARAM, value);
    else next.delete(LOCATION_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const firstTime = locations.length === 1 && !locations[0].address;

  const list = (
    <nav aria-label={t("locations.title")}>
      <ul className="flex flex-col gap-1">
        {locations.map((location) => (
          <li key={location.id}>
            <Link
              href={hrefOf(location.id)}
              aria-current={selected?.id === location.id && !creating ? "page" : undefined}
              className={cn(
                "flex flex-col rounded-control border px-3 py-2 hover:bg-surface-muted",
                selected?.id === location.id && !creating ? "border-brand bg-brand-soft" : "border-transparent",
              )}
            >
              <span className="font-medium text-text">{location.name}</span>
              <span className="text-sm text-text-muted">{place(location)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  const detail = creating ? (
    <LocationForm key={NEW} location={null} country={country} zone={zone} nextVisits={[]} listHref={hrefOf(null)} onlyOne={false} />
  ) : selected ? (
    <div className="flex flex-col gap-4">
      <LocationForm key={`${selected.id}:${selected.version}`} location={selected} country={country} zone={zone} nextVisits={nextVisits} listHref={hrefOf(null)} onlyOne={locations.length === 1} />
      {areas && <ServiceAreaPanel location={selected} country={selected.address?.country || country} areas={areas} />}
    </div>
  ) : (
    <EmptyState icon={<MapPin size={32} />} title={t("locations.nothingSelected")} />
  );

  return (
    <>
      <BackToStart />
      <PageHeader
        title={t("locations.title")}
        actions={
          <Link href={hrefOf(NEW)} className="inline-flex min-h-control items-center gap-2 rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted">
            <Plus aria-hidden size={16} />
            {t("locations.add")}
          </Link>
        }
      />
      {firstTime && !creating && (
        <Callout tone="info" className="mb-4">
          {t("locations.firstTime")}
        </Callout>
      )}
      {contact && <ContactForm contact={contact} />}
      <SplitView list={list} detail={detail} selected={chosen} />
    </>
  );
}
