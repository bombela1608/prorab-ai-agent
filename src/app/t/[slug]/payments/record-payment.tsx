"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useClient } from "urql";
import { PaymentInvoicesDocument, PaymentRecordDocument, PaymentTakeBackDocument, type OfflinePaymentMethod, type PaymentInvoicesQuery } from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { useReadOnlyReason } from "@/ui/data/shell";
import { Dialog } from "@/ui/dialog";
import { currencySymbol, formatDay, formatMoney, moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { allPages, payOrder, spread } from "./payment-model";

const METHODS: readonly OfflinePaymentMethod[] = ["CASH", "CHECK", "BANK"];
/** Longest note or reason. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;
const ZERO = BigInt(0);
const FIELD = "min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-2 text-base";

function problemOf(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "fields") return failure.errors.map((error) => error.text).join(" ");
  return failure.kind === "message" ? failure.text : t("errors.unknown");
}

type OpenNode = PaymentInvoicesQuery["invoices"]["nodes"][number];

const cents = (text: string) => {
  const value = parseMoney(text);
  return value === null ? null : BigInt(value);
};

export interface RecordPaymentProps {
  customer: { id: string; name: string };
  currency: string;
  zone: string;
  /** Opened from an invoice: it gets money first. */
  invoiceId?: string | null;
  /** Opened from an order: money goes on its open invoices, or is kept for it while it has none. */
  order?: { id: string; number: string; balance: string } | null;
  onClose: () => void;
  onRecorded: () => void;
}

/**
 * "Record payment", the same on the invoice, the order and the customer (MVP-F9). It asks for method, amount, date and
 * a note, suggests the balance and today, and spreads the amount over the open invoices, the oldest first; the parts can
 * be changed, and must add up to the payment.
 */
export function RecordPayment({ customer, currency, zone, invoiceId, order, onClose, onRecorded }: RecordPaymentProps) {
  const id = useId();
  const run = useRunChange();
  const client = useClient();
  // In the demo or a read-only company the dialog opens and can be filled in; recording is disabled (PILOT-F10).
  const readOnly = useReadOnlyReason();
  // Every open invoice of the customer, not only the first page (#156). "failed" when a page could not be loaded.
  const [loaded, setLoaded] = useState<{ customerId: string; nodes: OpenNode[] | "failed" } | null>(null);
  useEffect(() => {
    let current = true;
    void allPages(async (after) => (await client.query(PaymentInvoicesDocument, { customerId: customer.id, after }, { requestPolicy: "network-only" }).toPromise()).data?.invoices ?? null).then(
      (nodes) => {
        if (current) setLoaded({ customerId: customer.id, nodes: nodes ?? "failed" });
      },
    );
    return () => {
      current = false;
    };
  }, [client, customer.id]);
  const result = loaded?.customerId === customer.id ? loaded.nodes : null;
  const fetching = result === null;
  const failed = result === "failed";
  const invoices = useMemo(() => {
    const open = (Array.isArray(result) ? result : [])
      .filter((invoice) => !order || invoice.order?.id === order.id)
      .map((invoice) => ({ ...invoice, balance: BigInt(invoice.balance.amount) }));
    return payOrder(open, invoiceId);
  }, [result, order, invoiceId]);
  const forOrder = !fetching && !failed && invoices.length === 0 && order ? order : null;
  const suggested = forOrder
    ? BigInt(forOrder.balance)
    : invoiceId
      ? (invoices.find((invoice) => invoice.id === invoiceId)?.balance ?? ZERO)
      : invoices.reduce((sum, invoice) => sum + invoice.balance, ZERO);

  const [method, setMethod] = useState<OfflinePaymentMethod>("CASH");
  const [typed, setTyped] = useState<string | null>(null);
  const [today] = useState(() => dateInZone(new Date(), zone));
  const [receivedOn, setReceivedOn] = useState(today);
  const [note, setNote] = useState("");
  const [edited, setEdited] = useState<Map<string, string> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key] = useState(newKey);

  const amountText = typed ?? (suggested > ZERO ? moneyText(suggested) : "");
  const amount = cents(amountText);
  // The parts follow the amount until the person changes one.
  const automatic = spread(amount ?? ZERO, invoices);
  const partText = (invoiceKey: string) => edited?.get(invoiceKey) ?? moneyText(automatic.parts.get(invoiceKey) ?? ZERO);
  const parts = invoices.map((invoice) => ({ invoice, cents: cents(partText(invoice.id)) }));
  const partSum = parts.reduce((sum, part) => sum + (part.cents ?? ZERO), ZERO);

  const submit = async () => {
    setProblem(null);
    if (amount === null || amount <= ZERO) return setProblem(t("fields.money.invalid"));
    if (note.length > TEXT_MAX) return setProblem(t("errors.tooLongMax", { max: TEXT_MAX }));
    // Dates in the form YYYY-MM-DD compare as text in calendar order. The server checks it again.
    if (receivedOn > dateInZone(new Date(), zone)) return setProblem(t("payments.receivedLater"));
    if (!forOrder) {
      if (invoices.length === 0) return setProblem(t("payments.noOpen"));
      if (edited === null && automatic.left > ZERO) return setProblem(t("payments.tooHigh"));
      if (parts.some((part) => part.cents === null) || partSum !== amount) return setProblem(t("payments.partsDiffer", { sum: formatMoney(partSum, currency) }));
    }
    setSaving(true);
    const allocations = forOrder
      ? []
      : parts.filter((part) => part.cents! > ZERO).map((part) => ({ invoiceId: part.invoice.id, amount: { amount: String(part.cents), currency } }));
    const outcome = await run(
      PaymentRecordDocument,
      {
        input: { customerId: customer.id, method, amount: { amount: String(amount), currency }, allocations, orderId: forOrder?.id ?? null, receivedOn, note: note.trim() || null },
      },
      "paymentRecordOffline",
      key,
    );
    setSaving(false);
    if (outcome.kind === "ok") return onRecorded();
    setProblem(problemOf(outcome));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("payments.recordTitle")}
      actions={
        <>
          <Button onClick={onClose}>{t("payments.cancel")}</Button>
          {/* Until the open invoices are loaded, the payment cannot be given to them. */}
          <Button tone="primary" pending={saving || fetching} disabledReason={readOnly ?? (failed ? t("payments.invoicesFailed") : undefined)} onClick={() => void submit()}>
            {t("payments.recordAmount", { amount: amount !== null ? formatMoney(amount, currency) : "" })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem && (
          <Callout tone="danger" live>
            {problem}
          </Callout>
        )}
        <p>
          {t("payments.customer")}: <span className="font-semibold">{customer.name}</span>
        </p>
        <label className="flex flex-col gap-1">
          {t("payments.method")}
          <select className={FIELD} value={method} onChange={(event) => setMethod(event.target.value as OfflinePaymentMethod)}>
            {METHODS.map((entry) => (
              <option key={entry} value={entry}>
                {t(`payments.methods.${entry}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("payments.amount")}
          <span className="flex items-center gap-2">
            <span aria-hidden>{currencySymbol(currency)}</span>
            {/* Until the open invoices are loaded the amount waits: the balance then put in the field would join what was typed. */}
            <input className={FIELD} inputMode="decimal" readOnly={fetching} aria-busy={fetching || undefined} value={amountText} onChange={(event) => setTyped(event.target.value)} />
          </span>
        </label>
        <label className="flex flex-col gap-1">
          {t("payments.receivedOn")}
          <input className={FIELD} type="date" max={today} value={receivedOn} onChange={(event) => setReceivedOn(event.target.value)} />
        </label>
        {forOrder ? (
          <p className="text-text-muted">{t("payments.forOrder", { number: forOrder.number })}</p>
        ) : failed ? (
          <Callout tone="danger">{t("payments.invoicesFailed")}</Callout>
        ) : invoices.length === 0 ? (
          !fetching && <p className="text-text-muted">{t("payments.noOpen")}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="mb-1 text-left text-base font-semibold">{t("payments.forInvoices")}</caption>
            <thead>
              <tr className="text-text-muted">
                <th scope="col">{t("payments.invoice")}</th>
                <th scope="col">{t("payments.due")}</th>
                <th scope="col" className="text-right">
                  {t("payments.balance")}
                </th>
                <th scope="col" className="text-right">
                  {t("payments.gets")}
                </th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <th scope="row" className="font-normal">
                    {invoice.number}
                  </th>
                  <td>{invoice.dueAt ? formatDay(invoice.dueAt, zone) : ""}</td>
                  <td className="text-right">{formatMoney(invoice.balance, currency)}</td>
                  <td className="text-right">
                    <input
                      aria-label={t("payments.getsOf", { number: invoice.number ?? "" })}
                      className={`${FIELD} max-w-28 text-right`}
                      inputMode="decimal"
                      value={partText(invoice.id)}
                      onChange={(event) => setEdited(new Map([...invoices.map((entry) => [entry.id, partText(entry.id)] as const), [invoice.id, event.target.value]]))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <label className="flex flex-col gap-1" htmlFor={`${id}-note`}>
          {t("payments.note")}
          <input id={`${id}-note`} className={FIELD} value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

/** "Take back" asks for the reason, and always takes back the whole amount. */
export function TakeBack({ payment, onDone }: { payment: { id: string; amount: { amount: string; currency: string } }; onDone: () => void }) {
  const run = useRunChange();
  const readOnly = useReadOnlyReason();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key] = useState(newKey);
  const amount = formatMoney(payment.amount.amount, payment.amount.currency);
  const submit = async () => {
    if (!reason.trim()) return setProblem(t("errors.required"));
    setSaving(true);
    const outcome = await run(PaymentTakeBackDocument, { id: payment.id, reason: reason.trim() }, "paymentReturned", key);
    setSaving(false);
    if (outcome.kind === "ok") {
      setOpen(false);
      return onDone();
    }
    setProblem(problemOf(outcome));
  };
  return (
    <>
      <Button tone="quiet" onClick={() => setOpen(true)}>
        {t("payments.takeBack")}
      </Button>
      {open && (
        <Dialog
          open
          destructive
          onOpenChange={setOpen}
          title={t("payments.takeBackTitle", { amount })}
          description={t("payments.takeBackConsequence")}
          actions={
            <>
              <Button onClick={() => setOpen(false)}>{t("payments.cancel")}</Button>
              <Button tone="danger" pending={saving} disabledReason={readOnly ?? undefined} onClick={() => void submit()}>
                {t("payments.takeBack")}
              </Button>
            </>
          }
        >
          {problem && (
            <Callout tone="danger" live>
              {problem}
            </Callout>
          )}
          <label className="flex flex-col gap-1">
            {t("payments.reason")}
            <input className={FIELD} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </Dialog>
      )}
    </>
  );
}
