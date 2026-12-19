"use client";

import { useCallback, useMemo, useState } from "react";
import { LeadSaveDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { LeadFields, leadSchema, leadValues, leadValuesInput, type LeadValues, type SourceChoice } from "./lead-form";
import type { LeadCard } from "./lead-shared";

/** Values that fill a new lead, such as the contact and summary of a conversation. The source is chosen by its kind. */
export interface LeadFill {
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  need?: string | null;
  sourceKind?: string | null;
  /** The known customer the lead belongs to, such as the customer of a conversation. */
  customerId?: string | null;
}

/** A new lead: a name, a phone or an email, and the source, suggested as Phone. It starts in the first stage. */
export function NewLeadDrawer({ sources, currency, fill, onClose, onSaved }: { sources: SourceChoice[]; currency: string; fill?: LeadFill; onClose: () => void; onSaved: (lead: LeadCard) => void }) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const defaults = useMemo(() => {
    const empty = leadValues(null, sources);
    if (!fill) return empty;
    const source = sources.find((choice) => choice.active && choice.kind === fill.sourceKind);
    return {
      ...empty,
      contactName: fill.contactName ?? "",
      contactPhone: fill.contactPhone ?? "",
      contactEmail: fill.contactEmail ?? "",
      need: fill.need ?? "",
      sourceId: source?.id ?? empty.sourceId,
    };
  }, [sources, fill]);
  const customerId = fill?.customerId ?? null;
  const submit = useCallback(
    (values: LeadValues, attempt: Attempt) =>
      run(LeadSaveDocument, { id: null, version: null, input: { ...leadValuesInput(values, currency), ...(customerId ? { customerId } : {}) } }, "leadSave", attempt.key),
    [run, currency, customerId],
  );
  return (
    <Drawer open onClose={onClose} dirty={dirty} title={t("leads.newLead")}>
      <Form
        id="lead-new"
        schema={leadSchema}
        defaultValues={defaults}
        submit={submit}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as LeadCard)}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <LeadFields sources={sources} currency={currency} />
      </Form>
    </Drawer>
  );
}
