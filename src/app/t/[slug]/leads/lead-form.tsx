"use client";

import { z } from "zod";
import type { LeadInput } from "@/generated/graphql/staff";
import { MoneyField, SelectField, TextField } from "@/ui/fields";
import { moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import type { LeadCard } from "./lead-shared";

/** Longest name; longest need. See "Texts" in docs/milestones/README.md#values. */
const NAME_MAX = 200;
const NEED_MAX = 2000;

/** The source a new lead suggests: most requests come by phone. */
const SUGGESTED_SOURCE_KIND = "phone";

export interface SourceChoice {
  id: string;
  name: string;
  kind: string;
  active: boolean;
}

export const leadSchema = z
  .object({
    contactName: z.string().trim().max(NAME_MAX, t("errors.tooLongMax", { max: NAME_MAX })),
    contactPhone: z.string().trim(),
    contactEmail: z
      .string()
      .trim()
      .refine((value) => value === "" || z.email().safeParse(value).success, t("errors.email")),
    sourceId: z.string().min(1, t("errors.required")),
    need: z.string().trim().max(NEED_MAX, t("errors.tooLongMax", { max: NEED_MAX })),
    estimatedValue: z.string().refine((value) => value.trim() === "" || parseMoney(value) !== null, t("fields.money.invalid")),
  })
  .refine((values) => values.contactName !== "" || values.contactPhone !== "" || values.contactEmail !== "", { message: t("leads.nameNeeded"), path: ["contactName"] });

export type LeadValues = z.infer<typeof leadSchema>;

/** The values of the form for a lead, or for a new one with the suggested source. */
export function leadValues(lead: LeadCard | null, sources: SourceChoice[]): LeadValues {
  const suggested = sources.find((source) => source.active && source.kind === SUGGESTED_SOURCE_KIND) ?? sources.find((source) => source.active);
  return {
    contactName: lead?.contactName ?? "",
    contactPhone: lead?.contactPhone ?? "",
    contactEmail: lead?.contactEmail ?? "",
    sourceId: lead?.source.id ?? suggested?.id ?? "",
    need: lead?.need ?? "",
    estimatedValue: lead?.estimatedValue ? moneyText(lead.estimatedValue.amount) : "",
  };
}

/** The input of leadSave from the values of the form. */
export function leadValuesInput(values: LeadValues, currency: string): LeadInput {
  const amount = values.estimatedValue.trim() ? parseMoney(values.estimatedValue) : null;
  return {
    sourceId: values.sourceId,
    contactName: values.contactName.trim() || null,
    contactPhone: values.contactPhone.trim() || null,
    contactEmail: values.contactEmail.trim().toLowerCase() || null,
    need: values.need.trim() || null,
    estimatedValue: amount ? { amount, currency } : null,
  };
}

/** The fields of a lead, inside a Form. An archived source stays choosable only for the lead that has it. */
export function LeadFields({ sources, currency, currentSourceId }: { sources: SourceChoice[]; currency: string; currentSourceId?: string }) {
  const choices = sources.filter((source) => source.active || source.id === currentSourceId);
  return (
    <>
      <TextField name="contactName" label={t("leads.name")} hint={t("leads.nameHint")} autoComplete="off" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="contactPhone" label={t("leads.phone")} type="tel" inputMode="tel" autoComplete="off" />
        <TextField name="contactEmail" label={t("leads.email")} type="email" inputMode="email" autoComplete="off" />
      </div>
      <SelectField
        name="sourceId"
        label={t("leads.source")}
        options={choices.map((source) => ({
          value: source.id,
          label: source.name,
        }))}
        required
      />
      <TextField name="need" label={t("leads.need")} multiline />
      <MoneyField name="estimatedValue" label={t("leads.value")} currency={currency} />
    </>
  );
}
