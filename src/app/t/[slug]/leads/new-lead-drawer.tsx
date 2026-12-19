"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { LeadSaveDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { useShell } from "@/ui/data/shell";
import { Drawer } from "@/ui/drawer";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { LeadFields, leadSchema, leadValues, leadValuesInput, type LeadValues, type SourceChoice } from "./lead-form";
import { leadHref, type LeadCard } from "./lead-shared";

/** Values that fill a new lead, such as the contact and summary of a conversation. The source is chosen by its kind. */
export interface LeadFill {
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  need?: string | null;
  sourceKind?: string | null;
  /** The known customer the lead belongs to, such as the customer of a conversation. */
  customerId?: string | null;
  /** The conversation the lead comes from. It has at most one lead (#164). */
  conversationId?: string | null;
}

/** The refusal of a second lead for one conversation; it carries the first. */
const CONVERSATION_HAS_LEAD = "conversation_has_lead";

/** A new lead: a name, a phone or an email, and the source, suggested as Phone. It starts in the first stage. */
export function NewLeadDrawer({ sources, currency, fill, onClose, onSaved }: { sources: SourceChoice[]; currency: string; fill?: LeadFill; onClose: () => void; onSaved: (lead: LeadCard) => void }) {
  const run = useRunChange();
  const router = useRouter();
  const { slug } = useShell();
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
  const conversationId = fill?.conversationId ?? null;
  const submit = useCallback(
    async (values: LeadValues, attempt: Attempt) => {
      const outcome = await run(
        LeadSaveDocument,
        { id: null, version: null, input: { ...leadValuesInput(values, currency), ...(customerId ? { customerId } : {}), ...(conversationId ? { conversationId } : {}) } },
        "leadSave",
        attempt.key,
      );
      // The conversation got its lead meanwhile, such as from a colleague: open that one instead of a second (#164).
      const existing = outcome.kind === "refused" && outcome.errors[0]?.reason === CONVERSATION_HAS_LEAD ? (outcome.current as { id?: string } | null)?.id : undefined;
      if (existing) router.push(leadHref(slug, existing));
      return outcome;
    },
    [run, currency, customerId, conversationId, router, slug],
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
