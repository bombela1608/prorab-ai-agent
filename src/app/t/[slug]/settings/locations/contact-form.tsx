"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { z } from "zod";
import { CompanyContactSaveDocument } from "@/generated/graphql/staff";
import { contactFields, type CompanyContact } from "@/modules/company/contact";
import { useRunChange } from "@/ui/data/client";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { cn } from "@/ui/cn";
import { RECORD_SECTION } from "@/ui/record-section";

// The phone and email of the company (#243), both optional. They sit with the locations because the address of a
// location is the other part of what invoices show about the company.

const schema = z.object(contactFields);

/** The phone and email that invoices, their PDF and the emails to customers show. */
export function ContactForm({ contact }: { contact: CompanyContact }) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const submit = useCallback((values: CompanyContact, attempt: Attempt) => run(CompanyContactSaveDocument, { value: values }, "tenantSettingSet", attempt.key), [run]);

  return (
    <section aria-labelledby="company-contact" className={cn(RECORD_SECTION, "mb-4")}>
      <h2 id="company-contact" className="text-lg font-bold tracking-heading text-text">
        {t("companyContact.title")}
      </h2>
      <p className="mb-4 text-sm text-text-muted">{t("companyContact.hint")}</p>
      <Form
        id="company-contact"
        schema={schema}
        defaultValues={contact}
        submit={submit}
        submitLabel={t("companyContact.save")}
        onSaved={() => {
          toast({ tone: "success", message: t("companyContact.saved") });
          router.refresh();
        }}
        onReload={() => router.refresh()}
      >
        <TextField name="phone" label={t("companyContact.phone")} type="tel" autoComplete="tel" />
        <TextField name="email" label={t("companyContact.email")} type="email" autoComplete="email" />
      </Form>
    </section>
  );
}
