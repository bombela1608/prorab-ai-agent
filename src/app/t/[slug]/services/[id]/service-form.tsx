"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { z } from "zod";
import { ServiceArchiveDocument, ServiceSaveDocument, type ServiceFieldsFragment } from "@/generated/graphql/staff";
import { durationProblem, MINUTES_PER_HOUR, SERVICE_DURATION_MAX_MINUTES, SERVICE_TEXT_MAX } from "@/modules/catalog/rules";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { useCan } from "@/ui/data/shell";
import { MoneyField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { useToast } from "@/ui/toast";
import { cn } from "@/ui/cn";
import { RECORD_SECTION } from "@/ui/record-section";
import { BackToStart, useFromStart, useNextStep } from "../../back-to-start";
import { ServiceNeedsField, type Need, type Skill } from "../../skills/skill-fields";
import { keptQuery } from "../service-paths";

const WHOLE = /^\d+$/;
/** The duration a new service suggests: one hour. */
const NEW_HOURS = "1";
/** Where a service is done, as ServicePlace of the API. A new service is done at the customer, as on the server. */
const PLACES = ["CUSTOMER", "LOCATION"] as const;

const text = z.string().trim().min(1, t("errors.required")).max(SERVICE_TEXT_MAX, t("errors.tooLongMax", { max: SERVICE_TEXT_MAX }));

const schema = z
  .object({
    name: text,
    hours: z.string().trim().regex(WHOLE, t("services.wholeNumber")),
    minutes: z
      .string()
      .trim()
      .regex(WHOLE, t("services.wholeNumber"))
      .refine((value) => Number(value) < MINUTES_PER_HOUR, t("services.minutesRange")),
    unit: text,
    price: z.string().refine((value) => parseMoney(value) !== null, t("fields.money.invalid")),
    place: z.enum(PLACES),
    needs: z.array(z.object({ skillId: z.string(), quantity: z.string().trim().regex(/^[1-9]\d*$/, t("services.peopleWhole")) })),
  })
  .superRefine((values, issues) => {
    if (!WHOLE.test(values.hours) || !WHOLE.test(values.minutes)) return;
    const problem = durationProblem(Number(values.hours) * MINUTES_PER_HOUR + Number(values.minutes));
    if (problem === "too_short") issues.addIssue({ code: "custom", path: ["hours"], message: t("services.durationNeeded") });
    // Checked here as on the server, so the field says so instead of the request failing (#167).
    else if (problem === "too_long") {
      issues.addIssue({ code: "custom", path: ["hours"], message: t("services.durationTooLong", { hours: SERVICE_DURATION_MAX_MINUTES / MINUTES_PER_HOUR }) });
    }
  });

type Values = z.infer<typeof schema>;

function toValues(service: ServiceFieldsFragment | null): Values {
  const minutes = service?.durationMinutes ?? null;
  return {
    name: service?.name ?? "",
    hours: minutes === null ? NEW_HOURS : String(Math.floor(minutes / MINUTES_PER_HOUR)),
    minutes: minutes === null ? "0" : String(minutes % MINUTES_PER_HOUR),
    unit: service?.unit ?? t("services.defaultUnit"),
    price: service?.basePrice ? moneyText(service.basePrice.amount) : "",
    place: service?.place ?? PLACES[0],
    needs: (service?.requirements ?? []).flatMap((need): Need[] => (need.skill ? [{ skillId: need.skill.id, quantity: String(need.quantity) }] : [])),
  };
}

/** Adds or edits a service: name, duration in hours and minutes, unit, price, where it is done and the skills it needs. */
export function ServiceForm({ service, currency, skills }: { service: ServiceFieldsFragment | null; currency: string; skills: Skill[] }) {
  const run = useRunChange();
  const canCreateSkill = useCan("catalog.manage");
  const router = useRouter();
  const toast = useToast();
  const params = useSearchParams();
  const { slug } = useParams<{ slug: string }>();
  const listHref = `/t/${encodeURIComponent(slug)}/services${keptQuery(params)}`;
  const defaults = useMemo(() => toValues(service), [service]);

  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      run(
        ServiceSaveDocument,
        {
          id: service?.id ?? null,
          version: service ? attempt.version : null,
          input: {
            kind: "SERVICE",
            name: values.name,
            unit: values.unit,
            durationMinutes: Number(values.hours) * MINUTES_PER_HOUR + Number(values.minutes),
            price: { amount: parseMoney(values.price)!, currency },
            place: values.place,
            requirements: values.needs.map((need) => ({ skillId: need.skillId, quantity: Number(need.quantity) })),
          },
        },
        "catalogItemSave",
        attempt.key,
      ),
    [run, service, currency],
  );

  const fromStart = useFromStart();
  const nextStep = useNextStep();
  // From the setup, the next step opens at once (#366); otherwise the list.
  const back = () => {
    if (fromStart) return void nextStep();
    router.push(listHref);
    router.refresh();
  };

  return (
    <>
      <BackToStart />
      <PageHeader title={service ? service.name : t("services.newTitle")} />
      <section className={cn("max-w-xl", RECORD_SECTION)}>
        {service?.archivedAt && (
          <Callout tone="warning" className="mb-4">
            {t("services.isArchived")}
          </Callout>
        )}
        <Form
          id={`service-${service?.id ?? "new"}`}
          schema={schema}
          defaultValues={defaults}
          version={service?.version}
          submit={submit}
          toValues={(current) => toValues(current as ServiceFieldsFragment)}
          onSaved={(saved) => {
            toast({ tone: "success", message: t(service ? "services.saved" : "services.added", { name: (saved as ServiceFieldsFragment).name }) });
            back();
          }}
          onReload={() => router.refresh()}
          listHref={listHref}
          secondaryActions={
            service && !service.archivedAt ? (
              <ActionButton
                tone="danger"
                confirm={{ title: t("services.archiveTitle", { name: service.name }), consequence: t("services.archiveConsequence"), confirmLabel: t("services.archive"), destructive: true }}
                run={(key) => run(ServiceArchiveDocument, { id: service.id, version: service.version }, "catalogItemArchive", key)}
                successMessage={t("services.archived", { name: service.name })}
                onDone={back}
                onReload={() => router.refresh()}
              >
                {t("services.archive")}
              </ActionButton>
            ) : undefined
          }
        >
          <TextField name="name" label={t("services.name")} required autoComplete="off" />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-base font-semibold text-text">{t("services.duration")}</legend>
            <div className="grid max-w-xs grid-cols-2 gap-4">
              <TextField name="hours" label={t("services.hours")} inputMode="numeric" autoComplete="off" required />
              <TextField name="minutes" label={t("services.minutes")} inputMode="numeric" autoComplete="off" required />
            </div>
            <p className="text-sm text-text-muted">{t("services.durationHint")}</p>
          </fieldset>
          <TextField name="unit" label={t("services.unit")} hint={t("services.unitHint")} required autoComplete="off" />
          <MoneyField name="price" label={t("services.price")} hint={t("services.priceHint")} currency={currency} required />
          <SelectField
            name="place"
            label={t("services.place")}
            hint={t("services.placeHint")}
            options={[
              { value: "CUSTOMER", label: t("services.placeCustomer") },
              { value: "LOCATION", label: t("services.placeLocation") },
            ]}
            required
          />
          <ServiceNeedsField name="needs" skills={skills} canCreate={canCreateSkill} />
        </Form>
      </section>
    </>
  );
}
