"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "urql";
import {
  QuoteAcceptDocument,
  QuoteApproveDocument,
  QuotePricingDocument,
  QuoteRejectDocument,
  QuoteReviseDocument,
  QuoteRevisionsDocument,
  QuoteSaveDocument,
  QuoteSubmitDocument,
  QuoteWithdrawDocument,
  type QuoteFieldsFragment,
} from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { ACCEPT_NOTE_MAX, QUOTE_MESSAGE_MAX } from "@/modules/quotes/rules";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { useReadOnlyReason, useShell } from "@/ui/data/shell";
import { DocumentPreview } from "@/ui/document-preview";
import { formatMoment, formatMoney } from "@/ui/format";
import { LineItemsEditor } from "@/ui/line-items-editor";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { revisionsOf, validityText, WITHDRAWABLE } from "../quote-model";
import { quoteHref } from "../quote-paths";
import { ApprovalNotice, ReasonForm } from "./quote-approval";
import { draftOf, inputOf, sameDraft, type QuoteDraft } from "./quote-draft";
import { QuoteWayOn } from "./quote-way-on";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

/** A draft saves itself this long after the last change. See PILOT-F4: "1 second after a change". */
export const AUTOSAVE_DELAY_MS = 1000;
/** The totals follow the typed lines after this pause, as on a new order. */
const PRICING_DELAY_MS = 300;
const FIRST_REVISION = 1;

type Saving =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "failed"; reason: string }
  /** Another window saved first: `theirs` is the quote as it is now. Nothing saves until the person chooses. */
  | { kind: "conflict"; theirs: QuoteFieldsFragment };

export interface QuoteData {
  tenant: { timeZone: string; currency: string };
  catalogItems: { nodes: { id: string; name: string; archivedAt?: string | null; basePrice?: { amount: string } | null }[] };
  /** A quote without an id is new: its first save creates the draft. */
  quote: QuoteFieldsFragment;
}

function useDebounced<Value>(value: Value, delay: number): Value {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return current;
}

/** The text of a failure that is not a conflict. */
function reasonOf(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "fields") return failure.errors.map((error) => error.text).concat(failure.others ?? []).join(" ");
  return failure.kind === "message" ? failure.text : t("errors.unknown");
}

/**
 * One quote. A draft is edited in place, saves itself and asks before it overwrites another window; then it is reviewed as
 * the customer gets it and sent. A sent quote is read-only: Change makes the next revision. Every quote shows its history
 * and its revisions (PILOT-F4.2 and F4.3).
 */
export function QuoteView({ slug, data, canManage, now }: { slug: string; data: QuoteData; canManage: boolean; now: number }) {
  const router = useRouter();
  const toast = useToast();
  const initial = data.quote;
  const { currency, timeZone } = data.tenant;
  const run = useRunChange();
  const [quote, setQuote] = useState(initial);
  // A new quote starts with one empty line, as a new order does.
  const [draft, setDraft] = useState(() => {
    const start = draftOf(initial);
    return initial.id === "" && start.lines.length === 0 ? { ...start, lines: [{ key: "line-0", itemId: "", quantity: "1", unitPrice: "", discount: "" }] } : start;
  });
  const [saving, setSaving] = useState<Saving>({ kind: "idle" });
  const [reviewing, setReviewing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  /** The open form of a step that needs a text: sending the quote back with a comment, or an acceptance by phone. */
  const [answering, setAnswering] = useState<"reject" | "phone" | null>(null);
  const shell = useShell();
  // PILOT-F10: in the demo or a read-only company the changes of a quote stay visible, disabled with the reason.
  const readOnly = useReadOnlyReason();
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<{ pending: boolean; problem: string | null }>({ pending: false, problem: null });
  const [savedDraft, setSavedDraft] = useState<QuoteDraft>(() => draftOf(initial));
  const version = useRef(initial.version);
  // The server sent a newer version than the one shown, after a step of this page or a change elsewhere: show it. The
  // view stays mounted, so an open form or message stays (see page.tsx).
  if (initial.version > quote.version) {
    setQuote(initial);
    setDraft(draftOf(initial));
    setSavedDraft(draftOf(initial));
  }
  // Saves start from the newest version shown.
  useEffect(() => {
    if (quote.version > version.current) version.current = quote.version;
  }, [quote.version]);
  const counter = useRef(0);
  const newLineKey = useCallback(() => `new-${++counter.current}`, []);
  const isNew = quote.id === "";
  // In the demo a draft is shown as the customer would get it, not as an editor: its changes are switched off.
  const editable = canManage && quote.status === "DRAFT" && readOnly === null;
  const services = data.catalogItems.nodes.filter((item) => !item.archivedAt);
  const choices = services.map((item) => ({ id: item.id, name: item.name, price: item.basePrice?.amount ?? null }));
  const input = useMemo(() => inputOf(quote, draft, currency), [quote, draft, currency]);

  const save = useCallback(
    async (next: QuoteDraft, atVersion: number) => {
      const body = inputOf(quote, next, currency);
      if (!body || body.lines.length === 0) return;
      setSaving({ kind: "saving" });
      const outcome = await run(QuoteSaveDocument, { id: quote.id || null, input: body, version: quote.id ? atVersion : null }, "quoteSave", newKey());
      if (outcome.kind === "ok") {
        const fresh = outcome.value as QuoteFieldsFragment;
        version.current = fresh.version;
        setSavedDraft(next);
        setQuote(fresh);
        setSaving({ kind: "saved", at: fresh.updatedAt });
        // The first save of a new quote creates it: the address of the page becomes its own.
        if (!quote.id) router.replace(quoteHref(slug, fresh.id));
        return;
      }
      const failure = describeFailure(outcome);
      if (failure.kind === "conflict") return setSaving({ kind: "conflict", theirs: failure.current as QuoteFieldsFragment });
      setSaving({ kind: "failed", reason: reasonOf(outcome) });
    },
    [quote, currency, run, router, slug],
  );

  // Saves 1 second after the last change, unless nothing changed, a line is not complete, or another window waits for a choice.
  const blocked = saving.kind === "conflict" || saving.kind === "saving";
  useEffect(() => {
    if (!editable || blocked || !input || input.lines.length === 0 || sameDraft(draft, savedDraft)) return;
    const timer = window.setTimeout(() => void save(draft, version.current), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, savedDraft, input, editable, blocked, save]);

  const keepMine = (theirs: QuoteFieldsFragment) => void save(draft, theirs.version);
  const takeTheirs = (theirs: QuoteFieldsFragment) => {
    const next = draftOf(theirs);
    version.current = theirs.version;
    setSavedDraft(next);
    setQuote(theirs);
    setDraft(next);
    setSaving({ kind: "saved", at: theirs.updatedAt });
  };

  /** Runs a step of the workflow; on success the page shows the quote it returns, or opens the new revision. */
  const act = async (outcome: Promise<Outcome<unknown>>, done: (fresh: QuoteFieldsFragment) => void) => {
    setStep({ pending: true, problem: null });
    const result = await outcome;
    if (result.kind !== "ok") return setStep({ pending: false, problem: reasonOf(result) });
    setStep({ pending: false, problem: null });
    done(result.value as QuoteFieldsFragment);
  };
  const show = (fresh: QuoteFieldsFragment) => {
    version.current = fresh.version;
    setSavedDraft(draftOf(fresh));
    setQuote(fresh);
    setDraft(draftOf(fresh));
    setReviewing(false);
    setWithdrawing(false);
    setAnswering(null);
    router.refresh();
  };
  const send = () =>
    act(run(QuoteSubmitDocument, { id: quote.id, version: version.current }, "quoteSubmit", newKey()), (fresh) => {
      toast({ tone: "success", message: fresh.status === "SENT" ? t("quotes.sent", { number: fresh.number }) : t("quotes.waitsForApproval", { number: fresh.number }) });
      show(fresh);
    });
  const revise = () => act(run(QuoteReviseDocument, { id: quote.id, version: quote.version }, "quoteRevise", newKey()), (fresh) => router.push(quoteHref(slug, fresh.id)));
  const withdraw = () =>
    act(run(QuoteWithdrawDocument, { id: quote.id, reason: reason.trim() || null, version: quote.version }, "quoteWithdraw", newKey()), (fresh) => {
      toast({ tone: "success", message: t("quotes.withdrawn", { number: fresh.number }) });
      show(fresh);
    });

  const approve = () =>
    act(run(QuoteApproveDocument, { id: quote.id, version: quote.version }, "quoteApprove", newKey()), (fresh) => {
      toast({ tone: "success", message: t("quotes.approved", { number: fresh.number }) });
      show(fresh);
    });
  const reject = (comment: string) =>
    act(run(QuoteRejectDocument, { id: quote.id, comment, version: quote.version }, "quoteReject", newKey()), (fresh) => {
      toast({ tone: "success", message: t("quotes.rejected", { number: fresh.number }) });
      show(fresh);
    });
  const acceptByPhone = (note: string) =>
    act(run(QuoteAcceptDocument, { id: quote.id, note, version: quote.version }, "quoteAccept", newKey()), (fresh) => {
      toast({ tone: "success", message: t("quotes.acceptedByPhone", { number: fresh.number }) });
      show(fresh);
    });
  // By status and permission, as the other steps of this page. Nobody approves their own quote: the server refuses it, so
  // the page does not offer it (docs/state-machines.md, rule 8).
  const canDecide = !readOnly && quote.status === "PENDING_APPROVAL" && shell.permissions.includes("quote.approve") && quote.createdBy.id !== shell.memberId;
  const canAcceptByPhone = canManage && quote.status === "SENT";

  // Live totals of the typed lines, priced by the server as on a new order.
  const typed = JSON.stringify({ locationId: quote.location.id, lines: input?.lines ?? [] });
  const settled = useDebounced(typed, PRICING_DELAY_MS);
  const pricingInput = useMemo(() => JSON.parse(settled) as { locationId: string; lines: unknown[] }, [settled]);
  const [{ data: priced }] = useQuery({ query: QuotePricingDocument, variables: { input: pricingInput as never }, pause: !editable || pricingInput.lines.length === 0 });
  const totals = editable && priced && input ? priced.pricing : quote;
  const lineTotals = useMemo(() => {
    const byKey: Record<string, string> = {};
    if (editable && priced && priced.pricing.lines.length === draft.lines.length) draft.lines.forEach((line, index) => (byKey[line.key] = priced.pricing.lines[index].total.amount));
    return byKey;
  }, [editable, priced, draft.lines]);

  const [{ data: family }] = useQuery({ query: QuoteRevisionsDocument, variables: { customerId: quote.customer.id }, pause: isNew });
  const revisions = revisionsOf(quote.number, family?.quotes.nodes ?? []);

  const title = isNew
    ? t("quotes.newTitle", { customer: quote.customer.displayName })
    : quote.revision > FIRST_REVISION
      ? t("quotes.headingRevision", { number: quote.number, revision: quote.revision })
      : t("quotes.heading", { number: quote.number });
  const sums = [
    { label: t("quotes.subtotal"), amount: totals.subtotal.amount },
    { label: t("quotes.discount"), amount: totals.discount.amount },
    { label: t("quotes.tax"), amount: totals.tax.amount },
    { label: t("quotes.total"), amount: totals.total.amount },
  ];
  // Sending needs the draft as saved: the customer gets what the server has.
  const canReview = editable && !isNew && input !== null && input.lines.length > 0 && sameDraft(draft, savedDraft) && saving.kind !== "saving" && saving.kind !== "conflict";
  const field = "min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-3 text-base";
  const time = (value: string | null | undefined) => (value ? formatMoment(value, timeZone) : t("quotes.notYet"));
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ tone: "success", message: t("quotes.linkCopied") });
    } catch {
      toast({ tone: "danger", message: t("quotes.copyFailed") });
    }
  };

  return (
    <>
      <PageHeader
        title={title}
        status={isNew ? undefined : <StatusBadge machine="quote" state={quote.status} />}
        description={`${quote.customer.displayName} · ${quote.location.name} · ${validityText({ status: quote.status, validUntil: draft.validUntil }, timeZone, now)}`}
        actions={
          !isNew && (canManage || canDecide) && (
            <div className="flex flex-wrap gap-2">
              {canDecide && answering === null && (
                <>
                  <Button tone="primary" pending={step.pending} onClick={() => void approve()}>
                    {t("quotes.approve")}
                  </Button>
                  <Button onClick={() => setAnswering("reject")}>{t("quotes.reject")}</Button>
                </>
              )}
              {canAcceptByPhone && answering === null && (
                <Button disabledReason={readOnly ?? undefined} onClick={() => setAnswering("phone")}>
                  {t("quotes.acceptByPhone")}
                </Button>
              )}
              {canManage && quote.status === "SENT" && (
                <Button pending={step.pending} disabledReason={readOnly ?? undefined} onClick={() => void revise()}>
                  {t("quotes.change")}
                </Button>
              )}
              {canManage && WITHDRAWABLE.includes(quote.status) && !withdrawing && (
                <Button disabledReason={readOnly ?? undefined} onClick={() => setWithdrawing(true)}>
                  {t("quotes.withdraw")}
                </Button>
              )}
            </div>
          )
        }
      />
      <div className="flex max-w-4xl flex-col gap-4">
        {step.problem && (
          <Callout tone="danger" live>
            {step.problem}
          </Callout>
        )}
        <ApprovalNotice number={quote.number} status={quote.status} approval={quote.approval} />
        {answering === "reject" && (
          <ReasonForm
            label={t("quotes.rejectComment")}
            hint={t("quotes.rejectHint")}
            submit={t("quotes.rejectConfirm")}
            max={QUOTE_MESSAGE_MAX}
            tone="danger"
            pending={step.pending}
            onSubmit={(comment) => void reject(comment)}
            onCancel={() => setAnswering(null)}
          />
        )}
        {answering === "phone" && (
          <ReasonForm
            label={t("quotes.acceptNote")}
            hint={t("quotes.acceptHint")}
            submit={t("quotes.acceptConfirm")}
            max={ACCEPT_NOTE_MAX}
            pending={step.pending}
            onSubmit={(note) => void acceptByPhone(note)}
            onCancel={() => setAnswering(null)}
          />
        )}
        <QuoteWayOn slug={slug} quote={quote} onCopy={(url) => void copyLink(url)} />
        {quote.status === "SENT" && canManage && <p className="text-text-muted">{t("quotes.changeHint", { revision: quote.revision + 1 })}</p>}
        {withdrawing && (
          <section aria-label={t("quotes.withdraw")} className="flex flex-col gap-2 rounded-card border border-border p-4">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("quotes.withdrawReason")}
              <textarea className={`${field} py-2`} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <div className="flex gap-2">
              <Button onClick={() => setWithdrawing(false)}>{t("quotes.cancel")}</Button>
              <Button tone="danger" pending={step.pending} disabledReason={readOnly ?? undefined} onClick={() => void withdraw()}>
                {t("quotes.withdrawConfirm")}
              </Button>
            </div>
          </section>
        )}
        {saving.kind === "conflict" && (
          <Callout
            tone="warning"
            live
            action={
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => keepMine(saving.theirs)}>{t("quotes.keepMine")}</Button>
                <Button onClick={() => takeTheirs(saving.theirs)}>{t("quotes.takeTheirs")}</Button>
              </div>
            }
          >
            {t("quotes.conflict")}
          </Callout>
        )}
        {saving.kind === "failed" && (
          <Callout tone="danger" live action={<Button onClick={() => void save(draft, version.current)}>{t("quotes.retry")}</Button>}>
            {t("quotes.saveFailed", { reason: saving.reason })}
          </Callout>
        )}

        {reviewing ? (
          <section aria-labelledby="quote-preview" data-tour={TOUR_TARGET.quoteLines} className="flex flex-col gap-3">
            <h2 id="quote-preview" className="text-lg font-semibold">
              {t("quotes.preview")}
            </h2>
            <p className="text-text-muted">{t("quotes.previewHint")}</p>
            <DocumentPreview
              title={title}
              customer={quote.customer.displayName}
              address={quote.address?.address ?? null}
              lines={quote.lines.map((line) => ({ key: line.id, description: line.description, quantity: line.quantity, total: line.total.amount }))}
              sums={sums}
              currency={currency}
              validUntil={quote.validUntil}
              message={quote.message ?? null}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setReviewing(false)}>{t("quotes.backToEdit")}</Button>
              <Button tone="primary" pending={step.pending} onClick={() => void send()}>
                {t("quotes.send", { customer: quote.customer.displayName })}
              </Button>
            </div>
          </section>
        ) : editable ? (
          <>
            <LineItemsEditor label={t("quotes.lines")} lines={draft.lines} choices={choices} currency={currency} totals={lineTotals} errors={{}} onChange={(lines) => setDraft((current) => ({ ...current, lines }))} newKey={newLineKey} />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("quotes.validUntil")}
                <input type="date" className={field} value={draft.validUntil} onChange={(event) => setDraft((current) => ({ ...current, validUntil: event.target.value }))} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
                {t("quotes.message")}
                <textarea className={`${field} min-h-24 py-2`} value={draft.message} onChange={(event) => setDraft((current) => ({ ...current, message: event.target.value }))} />
              </label>
            </div>
            <dl className="ml-auto grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right tabular-nums">
              {sums.map((sum, index) => (
                <div key={sum.label} className="contents">
                  <dt className={index === sums.length - 1 ? "font-semibold" : undefined}>{sum.label}</dt>
                  <dd className={index === sums.length - 1 ? "font-semibold" : undefined}>{formatMoney(sum.amount, currency)}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="text-sm text-text-muted">
                {!input ? t("quotes.unsaved") : saving.kind === "saving" ? t("quotes.saving") : saving.kind === "saved" ? t("quotes.savedAt", { time: formatMoment(saving.at, timeZone) }) : ""}
              </p>
              {!isNew && (
                <Button tone="primary" disabled={!canReview} onClick={() => setReviewing(true)}>
                  {t("quotes.review")}
                </Button>
              )}
            </div>
          </>
        ) : (
          <div data-tour={TOUR_TARGET.quoteLines} className="flex flex-col gap-4">
            {quote.status === "DRAFT" && <p className="text-text-muted">{readOnly ?? t("quotes.readOnly")}</p>}
            <DocumentPreview
              title={title}
              customer={quote.customer.displayName}
              address={quote.address?.address ?? null}
              lines={quote.lines.map((line) => ({ key: line.id, description: line.description, quantity: line.quantity, total: line.total.amount }))}
              sums={sums}
              currency={currency}
              validUntil={quote.validUntil}
              message={quote.message ?? null}
            />
            {quote.status === "DRAFT" && canManage && !isNew && readOnly && (
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" disabledReason={readOnly}>
                  {t("quotes.send", { customer: quote.customer.displayName })}
                </Button>
              </div>
            )}
          </div>
        )}

        {!isNew && quote.status !== "DRAFT" && (
          <section aria-labelledby="quote-times">
            <h2 id="quote-times" className="mb-2 text-lg font-semibold">
              {t("quotes.times")}
            </h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
              <dt className="text-text-muted">{t("quotes.sentAt")}</dt>
              <dd>{time(quote.sentAt)}</dd>
              <dt className="text-text-muted">{t("quotes.viewedAt")}</dt>
              <dd>{time(quote.viewedAt)}</dd>
              <dt className="text-text-muted">{t("quotes.answeredAt")}</dt>
              <dd>{time(quote.acceptedAt)}</dd>
              {quote.acceptedAt && (
                <>
                  <dt className="text-text-muted">{t("quotes.acceptedBy")}</dt>
                  {/* A name is signed on the link; an acceptance by phone has the note of the member instead. */}
                  <dd>{quote.acceptedName ?? t("quotes.acceptedOutside")}</dd>
                </>
              )}
              {quote.acceptedNote && (
                <>
                  <dt className="text-text-muted">{t("quotes.acceptedNote")}</dt>
                  <dd className="whitespace-pre-line">{quote.acceptedNote}</dd>
                </>
              )}
              {quote.declineReason && (
                <>
                  <dt className="text-text-muted">{t("quotes.declineReason")}</dt>
                  <dd>{quote.declineReason}</dd>
                </>
              )}
            </dl>
          </section>
        )}

        {revisions.length > 1 && (
          <nav aria-label={t("quotes.revisions")}>
            <h2 className="mb-2 text-lg font-semibold">{t("quotes.revisions")}</h2>
            <ul className="flex flex-col gap-1">
              {revisions.map((revision) => (
                <li key={revision.id} className="flex items-center gap-3">
                  <Link href={quoteHref(slug, revision.id)} aria-current={revision.id === quote.id ? "page" : undefined} className="underline aria-[current=page]:font-semibold aria-[current=page]:no-underline">
                    {t("quotes.revisionItem", { revision: revision.revision })}
                  </Link>
                  <StatusBadge machine="quote" state={revision.status} />
                  {revision.sentAt && <span className="text-sm text-text-muted">{formatMoment(revision.sentAt, timeZone)}</span>}
                  {revision.publicUrl && (
                    <a href={revision.publicUrl} target="_blank" rel="noreferrer" className="text-sm text-brand underline">
                      {t("quotes.customerView")}
                      <span className="sr-only">{t("quotes.revisionItem", { revision: revision.revision })}</span>
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </>
  );
}
