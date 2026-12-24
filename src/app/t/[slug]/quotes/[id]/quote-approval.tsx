"use client";

import { useId, useState, type FormEvent } from "react";
import type { QuoteFieldsFragment } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { t } from "@/ui/messages";

type Approval = QuoteFieldsFragment["approval"];

/** "Ana Diaz or Ben Ray": the people who can decide, as one phrase. */
const either = (names: string[]) => new Intl.ListFormat("en-US", { style: "long", type: "disjunction" }).format(names);

/**
 * What the approval of a quote means for the person who reads it (PILOT-F4): who can approve a quote that waits, or, after
 * a rejection, who rejected it and why. The author reads the comment on the draft that came back.
 */
export function ApprovalNotice({ number, status, approval }: { number: string; status: string; approval: Approval }) {
  if (status === "PENDING_APPROVAL") {
    const names = (approval?.approvers ?? []).map((member) => member.name);
    return (
      <Callout tone="warning">
        {names.length > 0 ? t("quotes.waitsForApprovers", { number, approvers: either(names) }) : t("quotes.waitsForApproval", { number })}
      </Callout>
    );
  }
  if (status === "DRAFT" && approval?.decision === "REJECTED") {
    return (
      <Callout tone="danger" title={t("quotes.rejectedBy", { name: approval.decidedBy?.name ?? t("quotes.someone") })}>
        {approval.comment ?? ""}
      </Callout>
    );
  }
  return null;
}

/**
 * A short form with one required text, for a step that needs a reason: rejecting a quote with a comment, or recording that
 * the customer accepted by phone with a note. The text is checked before it is sent; the server checks it again.
 */
export function ReasonForm({
  label,
  hint,
  submit,
  max,
  pending,
  tone = "primary",
  onSubmit,
  onCancel,
}: {
  label: string;
  hint?: string;
  submit: string;
  max: number;
  pending: boolean;
  tone?: "primary" | "danger";
  onSubmit: (text: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const send = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return setMissing(true);
    onSubmit(value);
  };
  return (
    <form aria-label={label} onSubmit={send} noValidate className="flex flex-col gap-2 rounded-card border border-border p-4">
      <label htmlFor={`${id}-text`} className="text-sm font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      <textarea
        id={`${id}-text`}
        value={text}
        maxLength={max}
        required
        aria-invalid={missing || undefined}
        aria-describedby={[hint ? `${id}-hint` : null, missing ? `${id}-error` : null].filter(Boolean).join(" ") || undefined}
        onChange={(event) => {
          setText(event.target.value);
          if (missing && event.target.value.trim()) setMissing(false);
        }}
        className="min-h-24 w-full rounded-control border border-border-input bg-surface px-3 py-2 text-base"
      />
      {missing && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {t("quotes.fillIn")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onCancel}>
          {t("quotes.cancel")}
        </Button>
        <Button type="submit" tone={tone} pending={pending}>
          {submit}
        </Button>
      </div>
    </form>
  );
}
