"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useClient } from "urql";
import { z } from "zod";
import { SlugAvailableDocument, WorkspaceCreateDocument } from "@/generated/graphql/account";
import { COUNTRIES, CURRENCIES, INDUSTRIES, slugProblem, SUGGESTED_COUNTRY, SUGGESTED_CURRENCY, suggestSlug } from "@/modules/company/lists";
import { FULL_NAME_MAX_LENGTH } from "@/modules/identity/rules";
import { useRunChange } from "@/ui/data/client";
import { SelectField, TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t, type MessageKey } from "@/ui/messages";

/** How long after the last key the address is checked. */
const SLUG_CHECK_DELAY_MS = 400;

const schema = z.object({
  legalName: z.string().trim().min(1, t("errors.required")).max(FULL_NAME_MAX_LENGTH, t("errors.too_long")),
  slug: z.string().superRefine((slug, context) => {
    const problem = slugProblem(slug);
    if (problem) context.addIssue({ code: "custom", message: problem === "required" ? t("errors.required") : problem === "reserved" ? t("errors.taken") : t("account.newCompany.slugInvalid") });
  }),
  industry: z.string().min(1, t("errors.required")),
  country: z.string().min(1, t("errors.required")),
  timeZone: z.string().min(1, t("errors.required")),
  currency: z.string().min(1, t("errors.required")),
  invitationCode: z.string(),
});

type Values = z.infer<typeof schema>;

const noChanges = () => () => {};

/** Country and time zone from the browser, when it tells them. */
function browserDefaults(): Pick<Values, "country" | "timeZone"> {
  if (typeof window === "undefined") return { country: SUGGESTED_COUNTRY, timeZone: "" };
  const region = navigator.languages
    .map((language) => {
      try {
        return new Intl.Locale(language).maximize().region;
      } catch {
        return undefined;
      }
    })
    .find((code) => code && COUNTRIES.includes(code));
  return { country: region ?? SUGGESTED_COUNTRY, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "" };
}

function countryOptions() {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return COUNTRIES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort((a, b) => a.label.localeCompare(b.label));
}

/** The time zones of the browser's list, and the browser's own zone. The list leaves out UTC, which many computers use. */
function timeZoneOptions(own: string) {
  const zones = Intl.supportedValuesOf("timeZone");
  return (own && !zones.includes(own) ? [own, ...zones] : zones).map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }));
}

/** Name, address, industry, country, time zone and currency. Creating it opens the company. */
export function CompanyForm({ codeNeeded, termsVersion }: { codeNeeded: boolean; termsVersion: string }) {
  const run = useRunChange();
  // The browser's country and time zone are known only in the browser, so the form starts there and not on the server.
  const inBrowser = useSyncExternalStore(noChanges, () => true, () => false);
  const defaults = useMemo<Values | null>(
    () => (inBrowser ? { legalName: "", slug: "", industry: "", currency: SUGGESTED_CURRENCY, invitationCode: "", ...browserDefaults() } : null),
    [inBrowser],
  );
  const countries = useMemo(() => countryOptions(), []);
  const zones = useMemo(() => timeZoneOptions(defaults?.timeZone ?? ""), [defaults]);
  const submit = useCallback(
    (values: Values, attempt: { key: string }) =>
      run(
        WorkspaceCreateDocument,
        {
          input: {
            legalName: values.legalName.trim(),
            slug: values.slug,
            industry: values.industry,
            country: values.country,
            timeZone: values.timeZone,
            currency: values.currency,
            acceptedTermsVersion: termsVersion,
            invitationCode: codeNeeded ? values.invitationCode.trim() : null,
          },
        },
        "workspaceCreate",
        attempt.key,
      ),
    [run, termsVersion, codeNeeded],
  );
  if (!defaults) return null;

  const [before, after] = t("account.newCompany.terms").split("{terms}");
  return (
    <Form
      id="new-company"
      schema={schema}
      defaultValues={defaults}
      submit={submit}
      onSaved={(workspace) => window.location.assign(`/t/${encodeURIComponent((workspace as { slug: string }).slug)}`)}
      submitLabel={t("account.newCompany.submit")}
    >
      <TextField name="legalName" label={t("account.newCompany.name")} autoComplete="organization" required />
      <SlugField />
      <SelectField
        name="industry"
        label={t("account.newCompany.industry")}
        emptyLabel=""
        options={INDUSTRIES.map((industry) => ({ value: industry, label: t(`account.newCompany.industries.${industry}` as MessageKey) }))}
        required
      />
      <SelectField name="country" label={t("account.newCompany.country")} options={countries} required />
      <SelectField name="timeZone" label={t("account.newCompany.timeZone")} options={zones} emptyLabel="" required />
      <SelectField name="currency" label={t("account.newCompany.currency")} options={CURRENCIES.map((code) => ({ value: code, label: code }))} required />
      {codeNeeded && <TextField name="invitationCode" label={t("account.newCompany.invitationCode")} hint={t("account.newCompany.invitationCodeHint")} autoComplete="off" required />}
      <p className="text-sm text-text-muted">{t("account.newCompany.fixed")}</p>
      <p className="text-sm text-text-muted">
        {before}
        <a href="/terms" target="_blank" rel="noopener" className="font-medium text-brand underline">
          {t("account.newCompany.termsLink")}
        </a>
        {after}
      </p>
    </Form>
  );
}

type SlugState = { slug: string; state: "checking" | "free" | "taken" } | null;

/** The address, suggested from the name until the person changes it, and whether it is free 400 ms after typing. */
function SlugField() {
  const client = useClient();
  const form = useFormContext<Values>();
  const name = useWatch<Values, "legalName">({ name: "legalName" });
  const slug = useWatch<Values, "slug">({ name: "slug" });
  const own = useRef(false);
  const [check, setCheck] = useState<SlugState>(null);

  useEffect(() => {
    if (own.current) return;
    form.setValue("slug", suggestSlug(name ?? ""));
  }, [name, form]);

  useEffect(() => {
    if (!slug || slugProblem(slug)) return;
    let current = true;
    const timer = setTimeout(async () => {
      setCheck({ slug, state: "checking" });
      const result = await client.query(SlugAvailableDocument, { slug }, { requestPolicy: "network-only" }).toPromise();
      if (current && result.data) setCheck({ slug, state: result.data.slugAvailable ? "free" : "taken" });
    }, SLUG_CHECK_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [slug, client]);

  const shown = check?.slug === slug ? check : null;
  const problem = slug ? slugProblem(slug) : null;
  const status = problem === "invalid" ? null : problem === "reserved" ? t("account.newCompany.slugReserved", { slug }) : shown ? t(`account.newCompany.slug${shown.state === "checking" ? "Checking" : shown.state === "free" ? "Free" : "Taken"}`, { slug }) : null;

  return (
    <div className="flex flex-col gap-1">
      <TextField
        name="slug"
        label={t("account.newCompany.slug")}
        hint={t("account.newCompany.slugHint")}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        onInput={() => {
          own.current = true;
        }}
      />
      <p role="status" aria-live="polite" className={shown?.state === "taken" || problem === "reserved" ? "text-sm font-medium text-danger" : "text-sm text-text-muted"}>
        {status}
      </p>
    </div>
  );
}
