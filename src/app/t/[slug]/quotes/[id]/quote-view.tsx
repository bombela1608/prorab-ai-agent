"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "urql";
import { QuotePricingDocument, QuoteSaveDocument, type QuoteFieldsFragment, type QuotePageQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { formatMoment, formatMoney } from "@/ui/format";
import { LineItemsEditor } from "@/ui/line-items-editor";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { validityText } from "../quote-model";
import { draftOf, inputOf, sameDraft, type QuoteDraft } from "./quote-draft";

/** A draft saves itself this long after the last change. See PILOT-F4: "1 second after a change". */
export const AUTOSAVE_DELAY_MS = 1000;
/** The totals follow the typed lines after this pause, as on a new order. */
const PRICING_DELAY_MS = 300;

type Saving =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "failed"; reason: string }
  /** Another window saved first: `theirs` is the quote as it is now. Nothing saves until the person chooses. */
  | { kind: "conflict"; theirs: QuoteFieldsFragment };

function useDebounced<Value>(value: Value, delay: number): Value {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return current;
}

/** One quote: the editor of a draft, which saves itself and asks before it overwrites another window; else its lines. */
export function QuoteView({ data, canManage, now }: { slug: string; data: QuotePageQuery; canManage: boolean; now: number }) {
  const initial = data.quote!;
  const { currency, timeZone } = data.tenant;
  const run = useRunChange();
  const [quote, setQuote] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(initial));
  const [saving, setSaving] = useState<Saving>({ kind: "idle" });
  const saved = useRef<QuoteDraft>(draftOf(initial));
  const version = useRef(initial.version);
  const counter = useRef(0);
  const newLineKey = useCallback(() => `new-${++counter.current}`, []);
  const editable = canManage && quote.status === "DRAFT";
  const services = data.catalogItems.nodes.filter((item) => !item.archivedAt);
  const choices = services.map((item) => ({ id: item.id, name: item.name, price: item.basePrice?.amount ?? null }));
  const input = useMemo(() => inputOf(quote, draft, currency), [quote, draft, currency]);

  const save = useCallback(
    async (next: QuoteDraft, atVersion: number) => {
      const body = inputOf(quote, next, currency);
      if (!body) return;
      setSaving({ kind: "saving" });
      const outcome = await run(QuoteSaveDocument, { id: quote.id, input: body, version: atVersion }, "quoteSave", newKey());
      if (outcome.kind === "ok") {
        const fresh = outcome.value as QuoteFieldsFragment;
        version.current = fresh.version;
        saved.current = next;
        setQuote(fresh);
        setSaving({ kind: "saved", at: fresh.updatedAt });
        return;
      }
      const failure = describeFailure(outcome);
      if (failure.kind === "conflict") return setSaving({ kind: "conflict", theirs: failure.current as QuoteFieldsFragment });
      const reason = failure.kind === "fields" ? failure.errors.map((error) => error.text).join(" ") : failure.kind === "message" ? failure.text : t("errors.unknown");
      setSaving({ kind: "failed", reason });
    },
    [quote, currency, run],
  );

  // Saves 1 second after the last change, unless nothing changed, a line is not complete, or another window waits for a choice.
  const blocked = saving.kind === "conflict" || saving.kind === "saving";
  useEffect(() => {
    if (!editable || blocked || !input || sameDraft(draft, saved.current)) return;
    const timer = window.setTimeout(() => void save(draft, version.current), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, input, editable, blocked, save]);

  const keepMine = (theirs: QuoteFieldsFragment) => void save(draft, theirs.version);
  const takeTheirs = (theirs: QuoteFieldsFragment) => {
    const next = draftOf(theirs);
    version.current = theirs.version;
    saved.current = next;
    setQuote(theirs);
    setDraft(next);
    setSaving({ kind: "saved", at: theirs.updatedAt });
  };

  // Live totals of the typed lines, priced by the server as on a new order.
  const typed = JSON.stringify({ locationId: quote.location.id, lines: input?.lines ?? [] });
  const settled = useDebounced(typed, PRICING_DELAY_MS);
  const pricingInput = useMemo(() => JSON.parse(settled) as { locationId: string; lines: unknown[] }, [settled]);
  const [{ data: priced }] = useQuery({ query: QuotePricingDocument, variables: { input: pricingInput as never }, pause: !editable || pricingInput.lines.length === 0 });
  const totals = editable && priced && input ? priced.pricing : quote;
  const lineTotals = useMemo(() => {
    const byKey: Record<string, string> = {};
    if (editable && priced && priced.pricing.lines.length === draft.lines.length) draft.lines.forEach((line, index) => (byKey[line.key] = priced.pricing.lines[index].total.amount));
    if (!editable) quote.lines.forEach((line) => (byKey[line.id] = line.total.amount));
    return byKey;
  }, [editable, priced, draft.lines, quote.lines]);

  const title = quote.revision > 1 ? t("quotes.headingRevision", { number: quote.number, revision: quote.revision }) : t("quotes.heading", { number: quote.number });
  const field = "min-h-control w-full rounded-control border border-border-input bg-surface px-3 text-base";
  return (
    <>
      <PageHeader title={title} status={<StatusBadge machine="quote" state={quote.status} />} description={`${quote.customer.displayName} · ${validityText(quote, timeZone, now)}`} />
      <div className="flex max-w-4xl flex-col gap-4">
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
        {!editable && <p className="text-text-muted">{t("quotes.readOnly")}</p>}
        {editable ? (
          <LineItemsEditor label={t("quotes.lines")} lines={draft.lines} choices={choices} currency={currency} totals={lineTotals} errors={{}} onChange={(lines) => setDraft((current) => ({ ...current, lines }))} newKey={newLineKey} />
        ) : (
          <ul className="flex flex-col gap-1" aria-label={t("quotes.lines")}>
            {quote.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-4">
                <span>
                  {line.description} × {line.quantity}
                </span>
                <span className="tabular-nums">{formatMoney(line.total.amount, line.total.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("quotes.validUntil")}
            <input type="date" className={field} value={draft.validUntil} readOnly={!editable} onChange={(event) => setDraft((current) => ({ ...current, validUntil: event.target.value }))} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
            {t("quotes.message")}
            <textarea className={`${field} min-h-24 py-2`} value={draft.message} readOnly={!editable} onChange={(event) => setDraft((current) => ({ ...current, message: event.target.value }))} />
          </label>
        </div>
        <dl className="ml-auto grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right tabular-nums">
          <dt>{t("quotes.subtotal")}</dt>
          <dd>{formatMoney(totals.subtotal.amount, currency)}</dd>
          <dt>{t("quotes.discount")}</dt>
          <dd>{formatMoney(totals.discount.amount, currency)}</dd>
          <dt>{t("quotes.tax")}</dt>
          <dd>{formatMoney(totals.tax.amount, currency)}</dd>
          <dt className="font-semibold">{t("quotes.total")}</dt>
          <dd className="font-semibold">{formatMoney(totals.total.amount, currency)}</dd>
        </dl>
        {editable && (
          <p role="status" className="text-sm text-text-muted">
            {!input ? t("quotes.unsaved") : saving.kind === "saving" ? t("quotes.saving") : saving.kind === "saved" ? t("quotes.savedAt", { time: formatMoment(saving.at, timeZone) }) : ""}
          </p>
        )}
      </div>
    </>
  );
}
