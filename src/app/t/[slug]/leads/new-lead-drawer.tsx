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

/** A new lead: a name, a phone or an email, and the source, suggested as Phone. It starts in the first stage. */
export function NewLeadDrawer({ sources, currency, onClose, onSaved }: { sources: SourceChoice[]; currency: string; onClose: () => void; onSaved: (lead: LeadCard) => void }) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const defaults = useMemo(() => leadValues(null, sources), [sources]);
  const submit = useCallback(
    (values: LeadValues, attempt: Attempt) => run(LeadSaveDocument, { id: null, version: null, input: leadValuesInput(values, currency) }, "leadSave", attempt.key),
    [run, currency],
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
