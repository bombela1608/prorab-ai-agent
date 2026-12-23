"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { LocationArchiveDocument, LocationSaveDocument, type LocationFieldsFragment } from "@/generated/graphql/staff";
import { CLOSED_EVERY_DAY, hoursForForm } from "@/modules/company/business-hours";
import { LOCATION_NAME_MAX } from "@/modules/company/location-input";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { AddressField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { browserOptions, timeZoneOptions, useInBrowser } from "@/ui/places";
import { ScheduleField, scheduleSchema } from "@/ui/schedule-field";
import { useToast } from "@/ui/toast";
import { RECORD_SECTION, RECORD_SECTION_TITLE } from "@/ui/record-section";
import { useFromStart } from "../../back-to-start";
import { LOCATION_PARAM } from "./location-paths";

const text = (required: boolean) => {
  const base = z.string().trim().max(LOCATION_NAME_MAX, t("errors.tooLongMax", { max: LOCATION_NAME_MAX }));
  return required ? base.min(1, t("errors.required")) : base;
};

const schema = z.object({
  name: text(true),
  timeZone: z.string().min(1, t("errors.required")),
  address: z.object({ line1: text(true), line2: text(false), city: text(true), region: text(true), postalCode: text(true), country: z.string().length(2, t("errors.required")) }),
  businessHours: scheduleSchema,
});

type Values = z.infer<typeof schema>;

function toValues(location: LocationFieldsFragment | null, country: string, zone: string): Values {
  const address = location?.address;
  return {
    name: location?.name ?? "",
    timeZone: location?.timeZone ?? zone,
    address: {
      line1: address?.line1 ?? "",
      line2: address?.line2 ?? "",
      city: address?.city ?? "",
      region: address?.region ?? "",
      postalCode: address?.postalCode ?? "",
      // A country stored in lowercase is still the country of the list (#378).
      country: (address?.country || country).toUpperCase(),
    },
    // Hours stored in an older or partial shape get the shape of the form, so no hidden value stops the save (#378).
    businessHours: location ? hoursForForm(location.businessHours) : CLOSED_EVERY_DAY,
  };
}

/** How the next visits read in the saved zone and in the chosen one. The visits do not move. */
function ZonePreview({ saved, nextVisits }: { saved: string; nextVisits: string[] }) {
  const zone = useWatch<Values, "timeZone">({ name: "timeZone" });
  if (!zone || zone === saved) return null;
  const format = (instant: string, timeZone: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(instant));
  return (
    <Callout tone="info" live>
      {nextVisits.length === 0 ? (
        <p>{t("locations.zoneNoVisits")}</p>
      ) : (
        <>
          <p>{t("locations.zoneChanged", { zone: zone.replaceAll("_", " ") })}</p>
          <ul className="mt-2 list-disc pl-5">
            {nextVisits.map((visit) => (
              <li key={visit}>{t("locations.zoneVisit", { before: format(visit, saved), after: format(visit, zone) })}</li>
            ))}
          </ul>
        </>
      )}
    </Callout>
  );
}

/** Name, time zone, address and opening hours of a location. */
export function LocationForm({
  location,
  country,
  zone,
  nextVisits,
  listHref,
  onlyOne,
}: {
  location: LocationFieldsFragment | null;
  country: string;
  /** The zone of the company, which a new location suggests. */
  zone: string;
  nextVisits: string[];
  listHref: string;
  onlyOne: boolean;
}) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const fromStart = useFromStart();
  const { slug } = useParams<{ slug: string }>();
  const defaults = useMemo(() => toValues(location, country, zone), [location, country, zone]);
  const inBrowser = useInBrowser();
  const zones = useMemo(() => browserOptions(inBrowser, () => timeZoneOptions(location?.timeZone ?? "", zone), location?.timeZone ?? zone), [inBrowser, location, zone]);

  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      run(
        LocationSaveDocument,
        {
          id: location?.id ?? null,
          version: location ? attempt.version : null,
          input: {
            name: values.name,
            timeZone: values.timeZone,
            address: { ...values.address, line2: values.address.line2 || null },
            businessHours: values.businessHours,
          },
        },
        "locationSave",
        attempt.key,
      ),
    [run, location],
  );

  const saved = (record: unknown) => {
    const result = record as LocationFieldsFragment;
    toast({ tone: "success", message: t(location ? "locations.saved" : "locations.added", { name: result.name }) });
    if (fromStart) {
      router.push(`/t/${encodeURIComponent(slug)}`);
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set(LOCATION_PARAM, result.id);
    router.replace(`${url.pathname}${url.search}`);
    router.refresh();
  };

  return (
    <section className={RECORD_SECTION}>
      <h2 className={RECORD_SECTION_TITLE}>{location ? location.name : t("locations.newTitle")}</h2>
      <Form
        id={`location-${location?.id ?? "new"}`}
        schema={schema}
        defaultValues={defaults}
        version={location?.version}
        submit={submit}
        toValues={(current) => toValues(current as LocationFieldsFragment, country, zone)}
        onSaved={saved}
        onReload={() => router.refresh()}
        listHref={listHref}
        secondaryActions={
          location && !onlyOne ? (
            <ActionButton
              tone="danger"
              confirm={{
                title: t("locations.archiveTitle", { name: location.name }),
                consequence: t("locations.archiveConsequence"),
                confirmLabel: t("locations.archive"),
                destructive: true,
              }}
              run={(key) => run(LocationArchiveDocument, { id: location.id, version: location.version }, "locationArchive", key)}
              successMessage={t("locations.archived", { name: location.name })}
              onDone={() => {
                router.replace(listHref);
                router.refresh();
              }}
              onReload={() => router.refresh()}
            >
              {t("locations.archive")}
            </ActionButton>
          ) : undefined
        }
      >
        <TextField name="name" label={t("locations.name")} required autoComplete="off" />
        <SelectField name="timeZone" label={t("locations.timeZone")} options={zones} required />
        {location && <ZonePreview saved={location.timeZone} nextVisits={nextVisits} />}
        <AddressField name="address" label={t("locations.address")} required />
        <ScheduleField name="businessHours" label={t("locations.hours")} hint={t("locations.hoursHint")} />
      </Form>
    </section>
  );
}
