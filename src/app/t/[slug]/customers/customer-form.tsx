"use client";

import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { CustomerSaveDocument, type CustomerFieldsFragment } from "@/generated/graphql/staff";
import { CRM_NAME_MAX, CRM_TEXT_MAX } from "@/modules/crm/rules";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import type { Outcome } from "@/ui/data/outcome";
import { Drawer } from "@/ui/drawer";
import { AddressField, phoneProblem, PhoneField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { customerHref } from "./customer-paths";

export type Customer = CustomerFieldsFragment;

const CONTACT_KINDS = ["PHONE", "EMAIL"] as const;
type ContactKind = (typeof CONTACT_KINDS)[number] | "MESSENGER";

const addressSchema = z.object({
  line1: z.string().trim().min(1, t("errors.required")).max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
  line2: z.string().trim().max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
  city: z.string().trim().min(1, t("errors.required")).max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
  region: z.string().trim().min(1, t("errors.required")).max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
  postalCode: z.string().trim().min(1, t("errors.required")).max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
  country: z.string().regex(/^[A-Z]{2}$/, t("errors.required")),
});

/** The address of a row before it is checked: an empty new row is allowed. */
const looseAddress = z.object({ line1: z.string(), line2: z.string(), city: z.string(), region: z.string(), postalCode: z.string(), country: z.string() });

/** A row without an id, with nothing typed in it. The country is filled in by the form, so it does not count. */
function isBlankAddress(row: { id: string; label: string; address: z.infer<typeof looseAddress>; accessNotes: string }): boolean {
  const { line1, line2, city, region, postalCode } = row.address;
  return !row.id && [row.label, row.accessNotes, line1, line2, city, region, postalCode].every((value) => !value.trim());
}

/** The schema of the form; phones are checked in the country of the company. */
function schemaOf(country: string) {
  return z.object({
    kind: z.enum(["PERSON", "COMPANY"]),
    displayName: z.string().trim().min(1, t("errors.required")).max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })),
    contacts: z.array(
      z
        // `name` is not shown, but kept: the save replaces every contact with what the form sends.
        .object({ id: z.string(), kind: z.enum(CONTACT_KINDS), value: z.string().trim(), name: z.string() })
        .superRefine((contact, check) => {
          const problem =
            contact.kind === "PHONE" ? phoneProblem(contact.value, country) : contact.value && !z.email().safeParse(contact.value).success ? t("errors.email") : null;
          if (problem) check.addIssue({ code: "custom", message: problem, path: ["value"] });
        }),
    ),
    addresses: z.array(
      z
        .object({ id: z.string(), label: z.string().trim().max(CRM_NAME_MAX, t("errors.tooLongMax", { max: CRM_NAME_MAX })), address: looseAddress, accessNotes: z.string().trim().max(CRM_TEXT_MAX, t("errors.tooLongMax", { max: CRM_TEXT_MAX })) })
        // A new row left empty is dropped at saving, so it asks for nothing (#366); a started row needs a full address.
        .superRefine((row, check) => {
          if (isBlankAddress(row)) return;
          for (const issue of addressSchema.safeParse(row.address).error?.issues ?? []) check.addIssue({ code: "custom", message: issue.message, path: ["address", ...issue.path] });
        }),
    ),
    /** Contacts that the form does not show, such as messengers from conversations. They are sent back unchanged. */
    kept: z.array(z.object({ id: z.string(), kind: z.literal("MESSENGER"), value: z.string(), name: z.string(), isPrimary: z.boolean() })),
  });
}

type Values = z.infer<ReturnType<typeof schemaOf>>;

/**
 * The input of customerSave. Empty contacts are left out; the first of each kind is the primary one. The save replaces
 * every contact, so the contacts that the form does not show go back unchanged.
 */
function inputOf(values: Values) {
  const seen = new Set<string>();
  const shown = values.contacts
    .filter((contact) => contact.value.trim())
    .map((contact) => {
      const isPrimary = !seen.has(contact.kind);
      seen.add(contact.kind);
      return { ...(contact.id ? { id: contact.id } : {}), kind: contact.kind as ContactKind, value: contact.value.trim(), name: contact.name || null, isPrimary };
    });
  const kept = values.kept.map((contact) => ({ id: contact.id, kind: contact.kind as ContactKind, value: contact.value, name: contact.name || null, isPrimary: contact.isPrimary }));
  return {
    kind: values.kind,
    displayName: values.displayName.trim(),
    contacts: [...shown, ...kept],
    addresses: values.addresses.filter((entry) => !isBlankAddress(entry)).map((entry) => ({
      ...(entry.id ? { id: entry.id } : {}),
      label: entry.label.trim() || null,
      address: { ...entry.address, line2: entry.address.line2.trim() || null },
      accessNotes: entry.accessNotes.trim() || null,
    })),
  };
}

/** The phone or email belongs to another customer: the drawer says so with a link to them. */
const isKnown = (errors: { reason?: string | null }[]) => errors.some((error) => error.reason === "customer_known");

function ContactRows({ country }: { country: string }) {
  const { control } = useFormContext<Values>();
  const { fields, append, remove } = useFieldArray({ control, name: "contacts" });
  const kinds = useWatch({ control, name: "contacts" });
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-semibold">{t("customers.contacts")}</legend>
      {fields.map((field, index) => (
        <div key={field.id} className="grid grid-cols-[8rem_1fr_auto] items-start gap-2">
          <SelectField name={`contacts.${index}.kind`} label={t("customers.contactKind")} options={CONTACT_KINDS.map((kind) => ({ value: kind, label: t(`customers.kind.${kind}`) }))} required />
          {kinds?.[index]?.kind === "PHONE" ? (
            <PhoneField name={`contacts.${index}.value`} label={t("customers.phone")} country={country} />
          ) : (
            <TextField name={`contacts.${index}.value`} label={t("customers.email")} type="email" inputMode="email" autoComplete="off" />
          )}
          <Button tone="quiet" className="mt-7" aria-label={t("customers.removeContact", { number: index + 1 })} icon={<Trash2 aria-hidden size={16} />} onClick={() => remove(index)} />
        </div>
      ))}
      <div>
        <Button tone="quiet" icon={<Plus aria-hidden size={16} />} onClick={() => append({ id: "", kind: "PHONE", value: "", name: "" })}>
          {t("customers.addContact")}
        </Button>
      </div>
    </fieldset>
  );
}

function AddressRows({ country }: { country: string }) {
  const { control } = useFormContext<Values>();
  const { fields, append, remove } = useFieldArray({ control, name: "addresses" });
  return (
    <div className="flex flex-col gap-4">
      {fields.map((field, index) => (
        <div key={field.id} className="flex flex-col gap-3 rounded-card border border-border p-3">
          <TextField name={`addresses.${index}.label`} label={t("customers.addressLabel")} hint={t("customers.addressLabelHint")} />
          <AddressField name={`addresses.${index}.address`} label={t("customers.address", { number: index + 1 })} required />
          <TextField name={`addresses.${index}.accessNotes`} label={t("customers.accessNotes")} hint={t("customers.accessNotesHint")} multiline />
          <div>
            <Button tone="quiet" icon={<Trash2 aria-hidden size={16} />} onClick={() => remove(index)}>
              {t("customers.removeAddress", { number: index + 1 })}
            </Button>
          </div>
        </div>
      ))}
      <div>
        <Button tone="quiet" icon={<Plus aria-hidden size={16} />} onClick={() => append(emptyAddress(country))}>
          {t("customers.addAddress")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Creates or changes a customer with contacts and addresses. A phone or email of another customer names that customer
 * with a link to them, so the person can use them instead.
 */
export function CustomerDrawer({
  slug,
  customer,
  country,
  prefill,
  onClose,
  onSaved,
}: {
  slug: string;
  customer: Customer | null;
  country: string;
  /** What a new customer starts with, such as the contact of a lead. */
  prefill?: CustomerPrefill;
  onClose: () => void;
  onSaved: (customer: Customer) => void;
}) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const [known, setKnown] = useState<{ id: string; name: string } | null | "hidden">(null);
  const schema = useMemo(() => schemaOf(country), [country]);
  const defaults = useMemo(() => customerValues(customer, prefill, country), [customer, prefill, country]);
  const submit = useCallback(
    async (values: Values, attempt: Attempt): Promise<Outcome<unknown>> => {
      setKnown(null);
      const outcome = await run(CustomerSaveDocument, { id: customer?.id ?? null, version: customer ? attempt.version : null, input: inputOf(values) }, "customerSave", attempt.key);
      if (outcome.kind === "refused" && isKnown(outcome.errors)) {
        const other = outcome.current as Customer | null;
        // A customer outside the person's range is not named.
        setKnown(other && other.id !== customer?.id ? { id: other.id, name: other.displayName } : "hidden");
        return { kind: "refused", errors: outcome.errors, current: null };
      }
      return outcome;
    },
    [run, customer],
  );
  return (
    <Drawer open onClose={onClose} dirty={dirty} title={customer ? t("customers.editTitle", { name: customer.displayName }) : t("customers.newTitle")}>
      {known && (
        <Callout
          tone="warning"
          className="mb-4"
          action={
            known !== "hidden" ? (
              <Link href={customerHref(slug, known.id)} className="font-medium text-brand underline">
                {t("customers.useKnown", { name: known.name })}
              </Link>
            ) : undefined
          }
        >
          {known !== "hidden" ? t("customers.knownNamed", { name: known.name }) : t("errors.customer_known")}
        </Callout>
      )}
      <Form
        id={`customer-${customer?.id ?? "new"}`}
        schema={schema}
        defaultValues={defaults}
        version={customer?.version}
        submit={submit}
        toValues={(current) => customerValues(current as Customer)}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as Customer)}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
        // The callout above names the known customer; the form adds no second message.
        shownByPage={isKnown}
      >
        <SelectField name="kind" label={t("customers.kindLabel")} options={(["PERSON", "COMPANY"] as const).map((kind) => ({ value: kind, label: t(`customers.kind.${kind}`) }))} required />
        <TextField name="displayName" label={t("customers.name")} required autoComplete="off" />
        <ContactRows country={country} />
        <AddressRows country={country} />
      </Form>
    </Drawer>
  );
}

/** What a new customer can start with. */
export interface CustomerPrefill {
  displayName?: string | null;
  phone?: string | null;
  email?: string | null;
  /** Start with one empty address row, as for a new order, whose visit is mostly at the customer's home (#366). */
  withAddress?: boolean;
}

/**
 * The values of the form for a customer, or for a new one with a phone and email, empty or from `prefill`. `country` is
 * that of the company, for the empty address row that `prefill.withAddress` asks for.
 */
export function customerValues(customer: Customer | null, prefill: CustomerPrefill = {}, country = ""): Values {
  return {
    kind: customer?.kind ?? "PERSON",
    displayName: customer?.displayName ?? prefill.displayName ?? "",
    contacts: customer
      ? customer.contacts
          .filter((contact) => contact.kind !== "MESSENGER")
          .map((contact) => ({ id: contact.id, kind: contact.kind as "PHONE" | "EMAIL", value: contact.value, name: contact.name ?? "" }))
      : [
          { id: "", kind: "PHONE", value: prefill.phone ?? "", name: "" },
          { id: "", kind: "EMAIL", value: prefill.email ?? "", name: "" },
        ],
    kept: (customer?.contacts ?? [])
      .filter((contact) => contact.kind === "MESSENGER")
      .map((contact) => ({ id: contact.id, kind: "MESSENGER" as const, value: contact.value, name: contact.name ?? "", isPrimary: contact.isPrimary })),
    addresses: customer
      ? customer.addresses.map((entry) => ({
          id: entry.id,
          label: entry.label ?? "",
          address: { ...entry.address, line2: entry.address.line2 ?? "" },
          accessNotes: entry.accessNotes ?? "",
        }))
      : prefill.withAddress && country
        ? [emptyAddress(country)]
        : [],
  };
}

/** A new, empty address row in the country of the company. */
const emptyAddress = (country: string) => ({ id: "", label: "", address: { line1: "", line2: "", city: "", region: "", postalCode: "", country }, accessNotes: "" });
