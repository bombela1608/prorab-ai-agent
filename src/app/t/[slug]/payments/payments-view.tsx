"use client";

import { Banknote } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import {
  PaymentsDocument,
  type PaymentRowFragment,
  type PaymentsQuery,
  type PaymentsQueryVariables,
} from "@/generated/graphql/staff";
import { AvatarName } from "@/ui/avatar";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, useUrlFilters } from "@/ui/filter-bar";
import { formatCalendarDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { TOUR_TARGET } from "@/app/demo/tour-targets";
import { FROM_DAY_PARAM, TO_DAY_PARAM } from "../list-filters";
import { locationFilters } from "../location-filter";
import { TakeBack } from "./record-payment";

/**
 * The payments of the company. Money for an order without an invoice is marked; a received one can be taken back. The
 * date opens the payment, with its refunds (PILOT-F5). The dashboard's revenue opens the payments received on the days of its period (#433); the location is a filter.
 */
export function PaymentsView({
  slug,
  initial,
  variables,
  days = null,
  choices = [],
  canTakeBack,
}: {
  slug: string;
  initial: PaymentsQuery;
  /** The filter the page loaded the first rows with; the next pages use it too. */
  variables: Omit<PaymentsQueryVariables, "after">;
  /** The calendar days of the period, when the address names them. */
  days?: { from: string; to: string } | null;
  /** The locations the person may filter by. */
  choices?: readonly { id: string; name: string }[];
  canTakeBack: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const pathname = usePathname();
  const pick = useCallback((result: PaymentsQuery) => result.payments, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(
    PaymentsDocument,
    initial.payments,
    variables,
    pick,
  );
  const definitions = useMemo(() => locationFilters(choices), [choices]);
  const filters = useUrlFilters(definitions);

  const columns: Column<PaymentRowFragment>[] = [
    {
      key: "date",
      header: t("payments.date"),
      primary: true,
      cell: (payment) => formatCalendarDate(payment.receivedOn),
    },
    {
      key: "customer",
      header: t("payments.customer"),
      cell: (payment) => <AvatarName name={payment.customer.displayName} />,
    },
    {
      key: "method",
      header: t("payments.method"),
      cell: (payment) => (
        <>
          {t(`invoices.method.${payment.method}`)}
          {payment.note && (
            <span className="block text-sm text-text-muted">
              {payment.note}
            </span>
          )}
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
          {payment.order &&
            BigInt(payment.unallocated.amount) > BigInt(0) &&
            payment.status === "SUCCEEDED" && (
              <span className="block text-sm text-text-muted">
                {t("payments.notOnInvoice")}
              </span>
            )}
        </>
      ),
    },
    {
      key: "status",
      header: t("payments.status"),
      cell: (payment) => (
        <StatusBadge machine="payment" state={payment.status} />
      ),
    },
    {
      key: "collectedBy",
      header: t("payments.collectedBy"),
      cell: (payment) => payment.collectedBy?.fullName ?? t("payments.nobody"),
    },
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
      {days && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-brand-soft px-4 py-2 text-sm text-text">
          <span className="font-medium">
            {t("payments.receivedIn", {
              from: formatCalendarDate(days.from),
              to: formatCalendarDate(days.to),
            })}
          </span>
          <Link
            href={withoutDays(pathname, params)}
            className="inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline hover:text-brand-hover lg:min-h-control"
          >
            {t("payments.anyDay")}
          </Link>
        </p>
      )}
      {definitions.length > 0 && <FilterBar state={filters} />}
      <DataTable
        caption={
          days
            ? t("payments.receivedIn", {
                from: formatCalendarDate(days.from),
                to: formatCalendarDate(days.to),
              })
            : t("payments.title")
        }
        columns={columns}
        rows={nodes}
        onOpen={(payment) => router.push(`/t/${encodeURIComponent(slug)}/payments/${encodeURIComponent(payment.id)}`)}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        error={
          error
            ? {
                reference: error.kind === "failed" ? error.requestId : null,
                onRetry: loadMore,
              }
            : null
        }
        loading={filters.pending}
        empty={
          <EmptyState
            icon={<Banknote size={32} />}
            title={t("payments.empty")}
            description={t("payments.emptyHint")}
          />
        }
      />
    </div>
  );
}

/** The same list without the days of the period. */
function withoutDays(pathname: string, params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  next.delete(FROM_DAY_PARAM);
  next.delete(TO_DAY_PARAM);
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}
