"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { PaymentRefundDocument, type PaymentPageQuery } from "@/generated/graphql/staff";
import { REFUNDABLE_PAYMENT_STATUSES } from "@/modules/finance/rules";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { PROVIDER_METHODS, refundable } from "../../invoices/money-back";
import { RefundDialog } from "../../invoices/[id]/money-back-dialogs";

type Payment = NonNullable<PaymentPageQuery["payment"]>;
type Refund = Payment["refunds"][number];

/** The state of a refund: a card refund waits for the card company until it is settled or failed. */
function refundState(refund: Refund): string {
  if (refund.failedAt) return t("moneyBack.payment.failed");
  return refund.settledAt ? t("moneyBack.payment.settled") : t("moneyBack.payment.waiting");
}

/** A term and its value in the summary of the payment. */
function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * One payment (PILOT-F5): its summary, the invoices its money is on, each with a refund while some of the payment is
 * left, and the refunds made of it, with the credit note each made and its state.
 */
export function PaymentView({ slug, payment, zone, can }: { slug: string; payment: Payment; zone: string; can: { refund: boolean; invoices: boolean; customer: boolean } }) {
  const router = useRouter();
  const run = useRunChange();
  const toast = useToast();
  const [refundingFrom, setRefundingFrom] = useState<string | null>(null);
  const base = `/t/${encodeURIComponent(slug)}`;
  const currency = payment.amount.currency;
  const money = (amount: string | bigint) => formatMoney(amount, currency);
  const left = refundable(BigInt(payment.amount.amount), payment.refunds);
  const canRefund = can.refund && REFUNDABLE_PAYMENT_STATUSES.includes(payment.status.toLowerCase()) && left > BigInt(0);
  const invoiceLink = (invoice: { id: string; number: string | null }) =>
    can.invoices ? (
      <Link href={`${base}/invoices/${encodeURIComponent(invoice.id)}`} className="text-brand underline">
        {invoice.number}
      </Link>
    ) : (
      invoice.number
    );
  const from = payment.allocations.find((part) => part.invoice.id === refundingFrom)?.invoice ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("moneyBack.payment.title", { amount: money(payment.amount.amount) })} status={<StatusBadge machine="payment" state={payment.status} />} />

      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Term label={t("moneyBack.payment.customer")}>
          {can.customer ? (
            <Link href={`${base}/customers/${encodeURIComponent(payment.customer.id)}`} className="text-brand underline">
              {payment.customer.displayName}
            </Link>
          ) : (
            payment.customer.displayName
          )}
        </Term>
        <Term label={t("moneyBack.payment.method")}>{t(`invoices.method.${payment.method}`)}</Term>
        <Term label={t("moneyBack.payment.receivedOn")}>{formatCalendarDate(payment.receivedOn)}</Term>
        <Term label={t("moneyBack.payment.collectedBy")}>{payment.collectedBy?.fullName ?? t("payments.nobody")}</Term>
        <Term label={t("moneyBack.payment.given")}>{money(payment.refunded.amount)}</Term>
        {BigInt(payment.unallocated.amount) > BigInt(0) && <Term label={t("moneyBack.payment.credit")}>{money(payment.unallocated.amount)}</Term>}
        {payment.failureReason && <Term label={t("moneyBack.payment.failure")}>{payment.failureReason}</Term>}
        {payment.note && <Term label={t("payments.note")}>{payment.note}</Term>}
      </dl>

      <section aria-labelledby="payment-invoices">
        <h2 id="payment-invoices" className="mb-2 text-lg font-semibold">
          {t("moneyBack.payment.invoices")}
        </h2>
        {payment.allocations.length === 0 ? (
          <p className="text-text-muted">{t("moneyBack.payment.noInvoices")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {payment.allocations.map((part) => (
              <li key={part.invoice.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{invoiceLink(part.invoice)}</span>
                <StatusBadge machine="invoice" state={part.invoice.status} />
                <span className="text-text-muted">
                  {t("moneyBack.payment.onInvoice")}: <span className="tabular-nums">{money(part.amount.amount)}</span>
                </span>
                <span className="text-text-muted">
                  {t("moneyBack.payment.balance")}: <span className="tabular-nums">{money(part.invoice.balance.amount)}</span>
                </span>
                {canRefund && part.invoice.number && (
                  <Button onClick={() => setRefundingFrom(part.invoice.id)} aria-label={`${t("moneyBack.refundAction")} ${part.invoice.number}`}>
                    {t("moneyBack.refundAction")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="payment-refunds">
        <h2 id="payment-refunds" className="mb-2 text-lg font-semibold">
          {t("moneyBack.payment.refunds")}
        </h2>
        {payment.refunds.length === 0 ? (
          <p className="text-text-muted">{t("moneyBack.payment.noRefunds")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {payment.refunds.map((refund) => (
              <li key={refund.id} className="flex flex-col gap-1 rounded-control border border-border p-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-semibold tabular-nums">{money(refund.amount.amount)}</span>
                  <span className="text-text-muted">{formatDate(refund.createdAt, zone)}</span>
                  <span className={refund.failedAt ? "text-danger" : "text-text-muted"}>{refundState(refund)}</span>
                </div>
                <p className="text-sm">
                  <span className="text-text-muted">{t("moneyBack.payment.from")}: </span>
                  {refund.invoice ? (
                    refund.creditNote ? (
                      <>
                        {invoiceLink(refund.invoice)}, {t("moneyBack.payment.creditNote", { number: refund.creditNote.number })}
                      </>
                    ) : (
                      invoiceLink(refund.invoice)
                    )
                  ) : (
                    t("moneyBack.payment.fromCredit")
                  )}
                </p>
                <p className="text-sm break-words text-text-muted">{refund.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {from?.number && (
        <RefundDialog
          payment={payment}
          refundable={left}
          invoice={{ id: from.id, number: from.number, balance: from.balance }}
          customer={{ name: payment.customer.displayName, credit: payment.customer.credit }}
          save={(request, key) => run(PaymentRefundDocument, request, "paymentRefund", key)}
          onClose={() => setRefundingFrom(null)}
          onRefunded={() => {
            setRefundingFrom(null);
            toast({ tone: "success", message: t(PROVIDER_METHODS.includes(payment.method) ? "moneyBack.refundedCard" : "moneyBack.refundedByHand") });
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
