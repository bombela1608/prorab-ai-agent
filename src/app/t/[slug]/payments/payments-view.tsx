"use client";

import { Banknote } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { PaymentsDocument, type PaymentRowFragment, type PaymentsQuery, type PaymentsQueryVariables } from "@/generated/graphql/staff";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { formatCalendarDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { TakeBack } from "./record-payment";

/**
 * The payments of the company, or those of the filter of the page. Money for an order without an invoice is marked; a
 * received one can be taken back.
 */
export function PaymentsView({ initial, variables, filtered = false, canTakeBack }: { initial: PaymentsQuery; variables: Omit<PaymentsQueryVariables, "after">; filtered?: boolean; canTakeBack: boolean }) {
  const router = useRouter();
  const pick = useCallback((result: PaymentsQuery) => result.payments, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(PaymentsDocument, initial.payments, variables, pick);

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
          {BigInt(payment.refunded.amount) > BigInt(0) && (
            <span className="block text-sm text-text-muted">{t("payments.refundedPart", { amount: formatMoney(payment.refunded.amount, payment.refunded.currency) })}</span>
          )}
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
      header: "",
      cell: (payment) => (canTakeBack && payment.allowedEvents.includes("payment_returned") ? <TakeBack payment={payment} onDone={() => router.refresh()} /> : null),
    },
  ];

  return (
    <DataTable
      caption={t("payments.title")}
      columns={columns}
      rows={nodes}
      hasNextPage={hasNextPage}
      onLoadMore={loadMore}
      loadingMore={loadingMore}
      error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
      empty={
        filtered ? (
          <EmptyState icon={<Banknote size={32} />} title={t("payments.emptyReceived")} description={t("payments.emptyReceivedHint")} />
        ) : (
          <EmptyState icon={<Banknote size={32} />} title={t("payments.empty")} description={t("payments.emptyHint")} />
        )
      }
    />
  );
}
