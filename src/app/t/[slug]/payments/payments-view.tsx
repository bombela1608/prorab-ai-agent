"use client";

import { Banknote } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { PaymentsDocument, type PaymentRowFragment, type PaymentsQuery } from "@/generated/graphql/staff";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { formatCalendarDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { TOUR_TARGET } from "@/app/demo/tour-targets";
import { TakeBack } from "./record-payment";

const NO_VARIABLES = {};

/**
 * The payments of the company. Money for an order without an invoice is marked; a received one can be taken back. The
 * date opens the payment, with its refunds (PILOT-F5).
 */
export function PaymentsView({ slug, initial, canTakeBack }: { slug: string; initial: PaymentsQuery; canTakeBack: boolean }) {
  const router = useRouter();
  const pick = useCallback((result: PaymentsQuery) => result.payments, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(PaymentsDocument, initial.payments, NO_VARIABLES, pick);

  const columns: Column<PaymentRowFragment>[] = [
    { key: "date", header: t("payments.date"), primary: true, cell: (payment) => formatCalendarDate(payment.receivedOn) },
    { key: "customer", header: t("payments.customer"), cell: (payment) => payment.customer.displayName },
    {
      key: "method",
      header: t("payments.method"),
      cell: (payment) => (
        <>
          {t(`invoices.method.${payment.method}`)}
          {payment.note && <span className="block text-sm text-text-muted">{payment.note}</span>}
        </>
      ),
    },
    {
      key: "amount",
      header: t("payments.amount"),
      numeric: true,
      cell: (payment) => (
        <>
          {formatMoney(payment.amount.amount, payment.amount.currency)}
          {payment.order && BigInt(payment.unallocated.amount) > BigInt(0) && payment.status === "SUCCEEDED" && (
            <span className="block text-sm text-text-muted">{t("payments.notOnInvoice")}</span>
          )}
        </>
      ),
    },
    { key: "status", header: t("payments.status"), cell: (payment) => <StatusBadge machine="payment" state={payment.status} /> },
    { key: "collectedBy", header: t("payments.collectedBy"), cell: (payment) => payment.collectedBy?.fullName ?? t("payments.nobody") },
    {
      key: "actions",
      header: t("payments.actions"),
      // On a phone a card without Take back shows no empty "Actions" line.
      isEmpty: (payment) => !(canTakeBack && payment.allowedEvents.includes("payment_returned")),
      cell: (payment) => (canTakeBack && payment.allowedEvents.includes("payment_returned") ? <TakeBack payment={payment} onDone={() => router.refresh()} /> : null),
    },
  ];

  return (
    <div data-tour={TOUR_TARGET.paymentsList}>
      <DataTable
        caption={t("payments.title")}
        columns={columns}
        rows={nodes}
        onOpen={(payment) => router.push(`/t/${encodeURIComponent(slug)}/payments/${encodeURIComponent(payment.id)}`)}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<Banknote size={32} />} title={t("payments.empty")} description={t("payments.emptyHint")} />}
      />
    </div>
  );
}
