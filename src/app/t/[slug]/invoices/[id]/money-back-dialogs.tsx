"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useController, useWatch } from "react-hook-form";
import { z } from "zod";
import type { PaymentMethod } from "@/generated/graphql/staff";
import type { Outcome } from "@/ui/data/outcome";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { Dialog } from "@/ui/dialog";
import { MoneyField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatCalendarDate, formatMoney, moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { creditedOf, creditNoteMax, creditNotePreview, PROVIDER_METHODS, refundOutcomes } from "../money-back";

// Refund, credit note and "Will not be paid" of an invoice (PILOT-F5, #388). The operations come with PILOT-B5, so the
// dialogs take `save` and the page wires them once paymentRefund, creditNoteIssue and invoiceWriteOff are built (MVP-I4).

/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;
const ZERO = BigInt(0);

type MoneyInput = { amount: string; currency: string };
type Save<Request> = (request: Request, key: string) => Promise<Outcome<unknown>>;

const reasonSchema = z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX }));

/** An amount above zero and at most `most`, in cents. */
function amountSchema(most: bigint, currency: string) {
  return z.string().superRefine((text, context) => {
    const cents = parseMoney(text);
    if (cents === null || BigInt(cents) <= ZERO) return context.addIssue({ code: "custom", message: t("fields.money.invalid") });
    if (BigInt(cents) > most) context.addIssue({ code: "custom", message: t("moneyBack.atMost", { amount: formatMoney(most, currency) }) });
  });
}

/** The cents typed in the amount field, or null. */
function useTypedCents(): bigint | null {
  const text = useWatch<{ amount: string }, "amount">({ name: "amount" });
  const cents = parseMoney(text ?? "");
  return cents === null ? null : BigInt(cents);
}

/** Reports the typed amount to the dialog, which names it on its button. */
function AmountSpy({ onChange }: { onChange: (cents: bigint | null) => void }) {
  const cents = useTypedCents();
  useEffect(() => onChange(cents), [cents, onChange]);
  return null;
}

/** Rows of a term and its amount, such as the totals of the invoice after a credit note. */
function MoneyRows({ label, rows }: { label: string; rows: [string, string, boolean?][] }) {
  return (
    <dl aria-label={label} className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 rounded-control border border-border bg-surface-muted p-4">
      {rows.map(([term, value, strong]) => (
        <div key={term} className="contents">
          <dt className={strong ? "font-bold text-text" : "text-text-muted"}>{term}</dt>
          <dd className={strong ? "text-right font-bold text-text tabular-nums" : "text-right tabular-nums"}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Refund

/** The variables of paymentRefund. */
export interface RefundRequest {
  id: string;
  amount: MoneyInput;
  reason: string;
  creditNote: boolean;
  invoiceId: string;
  version: number | null | undefined;
}

export interface RefundDialogProps {
  payment: { id: string; version: number; method: PaymentMethod; amount: { amount: string; currency: string }; receivedOn: string };
  /** What is left of the payment to give back (`refundable` in money-back.ts). */
  refundable: bigint;
  invoice: { id: string; number: string; balance: { amount: string } };
  customer: { name: string; credit: { amount: string } };
  save: Save<RefundRequest>;
  onClose: () => void;
  onRefunded?: (payment: unknown) => void;
}

type RefundValues = { amount: string; reason: string; owed: "no" | "yes" };

/** "Does the customer still owe this amount?" with the balance of the invoice after each answer. */
function OwedQuestion({ currency, credit, balance }: { currency: string; credit: bigint; balance: bigint }) {
  const { field } = useController<RefundValues, "owed">({ name: "owed" });
  const cents = useTypedCents() ?? ZERO;
  const outcome = refundOutcomes(cents, credit, balance);
  const money = (value: bigint) => formatMoney(value, currency);
  const choices: { value: RefundValues["owed"]; title: string; detail: string }[] = [
    {
      value: "no",
      title: t("moneyBack.refund.no"),
      detail:
        outcome.fromInvoice > ZERO
          ? t("moneyBack.refund.noDetail", { creditNote: money(outcome.creditNote.creditNote), balance: money(outcome.creditNote.balance) })
          : t("moneyBack.refund.unchanged", { balance: money(balance) }),
    },
    {
      value: "yes",
      title: t("moneyBack.refund.yes"),
      detail: outcome.fromInvoice > ZERO ? t("moneyBack.refund.yesDetail", { balance: money(outcome.owed.balance) }) : t("moneyBack.refund.unchanged", { balance: money(balance) }),
    },
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-base font-semibold">{t("moneyBack.refund.question")}</legend>
      {choices.map((choice) => (
        <label key={choice.value} className="flex min-h-control cursor-pointer items-start gap-2 rounded-control border border-border p-3 transition-colors duration-[var(--motion-fast)] hover:border-brand/40 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
          <input type="radio" name={field.name} value={choice.value} checked={field.value === choice.value} onChange={() => field.onChange(choice.value)} className="mt-1 size-4 accent-brand" />
          <span className="min-w-0">
            <span className="font-semibold">{choice.title}</span>
            <span className="block text-sm text-text-muted">{choice.detail}</span>
          </span>
        </label>
      ))}
      {outcome.fromCredit > ZERO && <p className="text-sm text-text-muted">{t("moneyBack.refund.fromCredit", { amount: money(outcome.fromCredit) })}</p>}
    </fieldset>
  );
}

/**
 * "Refund" of a payment, from its invoice: amount, reason, and whether the customer still owes the amount, with the
 * balance after each answer. The first part comes from the credit of the customer, as PILOT-B5 gives it back first.
 */
export function RefundDialog({ payment, refundable, invoice, customer, save, onClose, onRefunded }: RefundDialogProps) {
  const currency = payment.amount.currency;
  const money = (value: bigint | string) => formatMoney(value, currency);
  const [typed, setTyped] = useState<bigint | null>(refundable);
  const schema = useMemo(() => z.object({ amount: amountSchema(refundable, currency), reason: reasonSchema, owed: z.enum(["no", "yes"]) }), [refundable, currency]);
  const submit = useCallback(
    (values: RefundValues, attempt: Attempt) =>
      save(
        {
          id: payment.id,
          amount: { amount: parseMoney(values.amount)!, currency },
          reason: values.reason.trim(),
          creditNote: values.owed === "no",
          invoiceId: invoice.id,
          version: attempt.version,
        },
        attempt.key,
      ),
    [save, payment.id, currency, invoice.id],
  );
  const viaProvider = PROVIDER_METHODS.includes(payment.method);
  const method = t(`moneyBack.methods.${payment.method}`);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("moneyBack.refund.title", { customer: customer.name })}
      description={t("moneyBack.refund.about", {
        amount: money(payment.amount.amount),
        method,
        date: formatCalendarDate(payment.receivedOn),
        invoice: invoice.number,
        refundable: money(refundable),
      })}
      destructive
    >
      <Form<RefundValues>
        id={`refund-${payment.id}`}
        schema={schema}
        defaultValues={{ amount: refundable > ZERO ? moneyText(refundable) : "", reason: "", owed: "no" }}
        version={payment.version}
        submit={submit}
        onSaved={onRefunded}
        submitLabel={typed !== null && typed > ZERO ? t("moneyBack.refund.submit", { amount: money(typed) }) : t("moneyBack.refund.submitPlain")}
        secondaryActions={<Button onClick={onClose}>{t("moneyBack.cancel")}</Button>}
      >
        <AmountSpy onChange={setTyped} />
        <MoneyField name="amount" label={t("moneyBack.amount")} currency={currency} required />
        <TextField name="reason" label={t("moneyBack.reason")} multiline required />
        <OwedQuestion currency={currency} credit={BigInt(customer.credit.amount)} balance={BigInt(invoice.balance.amount)} />
        <Callout tone="warning">{viaProvider ? t("moneyBack.refund.card") : t("moneyBack.refund.byHand", { method: method.toLowerCase() })}</Callout>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Credit note

/** The variables of creditNoteIssue. */
export interface CreditNoteRequest {
  invoiceId: string;
  amount: MoneyInput;
  reason: string;
}

export interface CreditNoteDialogProps {
  invoice: { id: string; number: string; total: { amount: string; currency: string }; paid: { amount: string }; creditNotes: readonly { amount: { amount: string } }[] };
  customer: { name: string };
  save: Save<CreditNoteRequest>;
  onClose: () => void;
  onIssued?: (creditNote: unknown) => void;
}

/** The totals of the invoice with the typed credit note, and where money paid above them goes. */
function CreditNoteTotals({ invoice, credited, customer }: { invoice: CreditNoteDialogProps["invoice"]; credited: bigint; customer: string }) {
  const currency = invoice.total.currency;
  const money = (value: bigint) => formatMoney(value, currency);
  const cents = useTypedCents() ?? ZERO;
  const total = BigInt(invoice.total.amount);
  const paid = BigInt(invoice.paid.amount);
  const after = creditNotePreview(total, credited, paid, cents);
  const rows: [string, string, boolean?][] = [
    [t("invoices.total"), money(total)],
    ...(credited > ZERO ? [[t("moneyBack.creditNote.earlier"), `−${money(credited)}`] as [string, string]] : []),
    [t("moneyBack.creditNote.this"), `−${money(cents)}`],
    [t("invoices.paid"), money(paid)],
    after.credit > ZERO ? [t("moneyBack.creditNote.credit"), money(after.credit), true] : [t("invoices.balance"), money(after.balance), true],
  ];
  return (
    <>
      <MoneyRows label={t("moneyBack.creditNote.after")} rows={rows} />
      {after.credit > ZERO && <Callout tone="info">{t("moneyBack.creditNote.becomesCredit", { amount: money(after.credit), customer })}</Callout>}
    </>
  );
}

/** "Credit note": an amount with tax and a reason, and the invoice as it will be afterwards. */
export function CreditNoteDialog({ invoice, customer, save, onClose, onIssued }: CreditNoteDialogProps) {
  const currency = invoice.total.currency;
  const credited = creditedOf(invoice.creditNotes);
  const most = creditNoteMax(BigInt(invoice.total.amount), credited);
  const schema = useMemo(() => z.object({ amount: amountSchema(most, currency), reason: reasonSchema }), [most, currency]);
  const submit = useCallback(
    (values: { amount: string; reason: string }, attempt: Attempt) =>
      save({ invoiceId: invoice.id, amount: { amount: parseMoney(values.amount)!, currency }, reason: values.reason.trim() }, attempt.key),
    [save, invoice.id, currency],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("moneyBack.creditNote.title", { number: invoice.number })}>
      <Form
        id={`credit-note-${invoice.id}`}
        schema={schema}
        defaultValues={{ amount: "", reason: "" }}
        submit={submit}
        onSaved={onIssued}
        submitLabel={t("moneyBack.creditNote.submit")}
        secondaryActions={<Button onClick={onClose}>{t("moneyBack.cancel")}</Button>}
      >
        <MoneyField name="amount" label={t("moneyBack.creditNote.amount")} currency={currency} hint={t("moneyBack.atMost", { amount: formatMoney(most, currency) })} required />
        <TextField name="reason" label={t("moneyBack.reason")} multiline required />
        <CreditNoteTotals invoice={invoice} credited={credited} customer={customer.name} />
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Will not be paid

/** The variables of invoiceWriteOff. */
export interface WriteOffRequest {
  id: string;
  reason: string;
  version: number | null | undefined;
}

export interface WriteOffDialogProps {
  invoice: { id: string; version: number; number: string; balance: { amount: string; currency: string } };
  save: Save<WriteOffRequest>;
  onClose: () => void;
  onWrittenOff?: (invoice: unknown) => void;
}

/** "Will not be paid" asks first, with the balance that stops counting as unpaid, and needs a reason. */
export function WriteOffDialog({ invoice, save, onClose, onWrittenOff }: WriteOffDialogProps): ReactNode {
  const schema = useMemo(() => z.object({ reason: reasonSchema }), []);
  const submit = useCallback(
    (values: { reason: string }, attempt: Attempt) => save({ id: invoice.id, reason: values.reason.trim(), version: attempt.version }, attempt.key),
    [save, invoice.id],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("moneyBack.writeOff.title", { number: invoice.number })}
      description={t("moneyBack.writeOff.consequence", { balance: formatMoney(invoice.balance.amount, invoice.balance.currency) })}
      destructive
    >
      <Form
        id={`write-off-${invoice.id}`}
        schema={schema}
        defaultValues={{ reason: "" }}
        version={invoice.version}
        submit={submit}
        onSaved={onWrittenOff}
        submitLabel={t("moneyBack.writeOff.submit")}
        secondaryActions={<Button onClick={onClose}>{t("moneyBack.cancel")}</Button>}
      >
        <TextField name="reason" label={t("moneyBack.reason")} multiline required />
      </Form>
    </Dialog>
  );
}
