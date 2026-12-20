"use client";

import { useCallback, useMemo, useRef } from "react";
import { useWatch } from "react-hook-form";
import { useQuery } from "urql";
import { z } from "zod";
import { LeadColumnDocument, LeadDisqualifyDocument, LeadLoseDocument, LeadMoveDocument, LeadSaveDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { newKey, useRunChange } from "@/ui/data/client";
import type { Outcome } from "@/ui/data/outcome";
import { Dialog } from "@/ui/dialog";
import { SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { BOARD_STATUSES, leadInput, leadName, type LeadCard } from "./lead-shared";

/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const REASON_MAX = 2000;
/** Longest need. See "Texts" in docs/milestones/README.md#values. */
const NEED_MAX = 2000;

/** The reasons of "not a request", as the lead workflow names them. */
const DISQUALIFY_REASONS = ["spam", "duplicate", "not_served"] as const;

interface DialogProps {
  lead: LeadCard;
  onClose: () => void;
  /** With the changed lead. */
  onDone: (lead: LeadCard) => void;
}

const loseSchema = z.object({
  reason: z.string().trim().min(1, t("errors.required")).max(REASON_MAX, t("errors.tooLongMax", { max: REASON_MAX })),
});

/** Moving to Lost asks for the reason. */
export function LoseDialog({ lead, onClose, onDone }: DialogProps) {
  const run = useRunChange();
  const name = leadName(lead);
  const submit = useCallback(
    (values: z.infer<typeof loseSchema>, attempt: Attempt) =>
      run(LeadLoseDocument, { id: lead.id, reason: values.reason.trim(), version: attempt.version }, "leadLose", attempt.key),
    [run, lead.id],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("leads.loseTitle", { name })} description={t("leads.loseIntro")}>
      <Form
        id={`lose-${lead.id}`}
        schema={loseSchema}
        defaultValues={{ reason: "" }}
        version={lead.version}
        submit={submit}
        onSaved={(saved) => onDone(saved as LeadCard)}
        submitLabel={t("leads.loseConfirm")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <TextField name="reason" label={t("leads.lostReason")} multiline required />
      </Form>
    </Dialog>
  );
}

const disqualifySchema = z
  .object({ reason: z.enum(DISQUALIFY_REASONS), duplicateOfId: z.string() })
  .refine((values) => values.reason !== "duplicate" || values.duplicateOfId !== "", { message: t("leads.duplicateNeeded"), path: ["duplicateOfId"] });

/** The other lead of a duplicate: the newest leads on the board, without this one. */
function DuplicateField({ lead }: { lead: LeadCard }) {
  const reason = useWatch({ name: "reason" }) as string;
  const variables = useMemo(
    () => ({
      filter: { status: BOARD_STATUSES },
      sort: "NEWEST_FIRST" as const,
    }),
    [],
  );
  const [{ data }] = useQuery({
    query: LeadColumnDocument,
    variables,
    pause: reason !== "duplicate",
  });
  if (reason !== "duplicate") return null;
  const others = (data?.leads.nodes ?? []).filter((other) => other.id !== lead.id);
  return (
    <SelectField
      name="duplicateOfId"
      label={t("leads.duplicateOf")}
      emptyLabel={data ? t("leads.duplicateChoose") : t("common.loading")}
      options={others.map((other) => ({
        value: other.id,
        label: [leadName(other), other.need].filter(Boolean).join(" · "),
      }))}
      required
    />
  );
}

/** "Not a request": spam, a duplicate of another lead, or a request the company does not serve. */
export function DisqualifyDialog({ lead, onClose, onDone }: DialogProps) {
  const run = useRunChange();
  const name = leadName(lead);
  const submit = useCallback(
    (values: z.infer<typeof disqualifySchema>, attempt: Attempt) =>
      run(
        LeadDisqualifyDocument,
        {
          id: lead.id,
          reason: values.reason,
          duplicateOfId: values.reason === "duplicate" ? values.duplicateOfId : null,
          version: attempt.version,
        },
        "leadDisqualify",
        attempt.key,
      ),
    [run, lead.id],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("leads.disqualifyTitle", { name })} description={t("leads.disqualifyIntro")}>
      <Form
        id={`disqualify-${lead.id}`}
        schema={disqualifySchema}
        defaultValues={{ reason: "spam", duplicateOfId: "" }}
        version={lead.version}
        submit={submit}
        onSaved={(saved) => onDone(saved as LeadCard)}
        submitLabel={t("leads.disqualifyConfirm")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <SelectField
          name="reason"
          label={t("leads.disqualifyReason")}
          options={DISQUALIFY_REASONS.map((value) => ({
            value,
            label: t(`leads.disqualify.${value}`),
          }))}
          required
        />
        <DuplicateField lead={lead} />
      </Form>
    </Dialog>
  );
}

const qualifySchema = z
  .object({
    need: z.string().trim().min(1, t("errors.required")).max(NEED_MAX, t("errors.tooLongMax", { max: NEED_MAX })),
    contactPhone: z.string().trim(),
    contactEmail: z
      .string()
      .trim()
      .refine((value) => value === "" || z.email().safeParse(value).success, t("errors.email")),
  })
  .refine((values) => values.contactPhone !== "" || values.contactEmail !== "", { message: t("leads.contactNeeded"), path: ["contactPhone"] });

/**
 * Moving to a stage of Qualified without a need or a contact: a form for what is missing, then the move.
 * The two changes have their own keys, kept for the key of the attempt, so a retry repeats neither.
 */
export function QualifyDialog({ lead, stageId, onClose, onDone }: DialogProps & { stageId: string }) {
  const run = useRunChange();
  const name = leadName(lead);
  // Each attempt has one key; the save and the move each need their own, the same for every retry of the attempt.
  const keys = useRef(new Map<string, { save: string; move: string }>());
  const keysOf = (key: string) => {
    if (!keys.current.has(key)) keys.current.set(key, { save: newKey(), move: newKey() });
    return keys.current.get(key)!;
  };
  const submit = useCallback(
    async (values: z.infer<typeof qualifySchema>, attempt: Attempt): Promise<Outcome<unknown>> => {
      const changes = {
        need: values.need.trim(),
        contactPhone: values.contactPhone.trim() || null,
        contactEmail: values.contactEmail.trim().toLowerCase() || null,
      };
      const saved = await run(
        LeadSaveDocument,
        {
          id: lead.id,
          version: attempt.version,
          input: leadInput(lead, changes),
        },
        "leadSave",
        keysOf(attempt.key).save,
      );
      if (saved.kind !== "ok") return saved;
      const version = (saved.value as LeadCard).version;
      return run(LeadMoveDocument, { id: lead.id, stageId, version }, "leadMove", keysOf(attempt.key).move);
    },
    [run, lead, stageId],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("leads.qualifyTitle", { name })} description={t("leads.qualifyIntro")}>
      <Form
        id={`qualify-${lead.id}`}
        schema={qualifySchema}
        defaultValues={{
          need: lead.need ?? "",
          contactPhone: lead.contactPhone ?? "",
          contactEmail: lead.contactEmail ?? "",
        }}
        version={lead.version}
        submit={submit}
        onSaved={(saved) => onDone(saved as LeadCard)}
        submitLabel={t("leads.qualifyConfirm")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <TextField name="need" label={t("leads.need")} multiline required />
        <TextField name="contactPhone" label={t("leads.phone")} type="tel" inputMode="tel" autoComplete="off" />
        <TextField name="contactEmail" label={t("leads.email")} type="email" inputMode="email" autoComplete="off" />
      </Form>
    </Dialog>
  );
}
