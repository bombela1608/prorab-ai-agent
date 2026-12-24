"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { InvoicesDocument, type InvoiceRowFragment, type InvoicesQuery } from "@/generated/graphql/staff";
import { AvatarName } from "@/ui/avatar";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { formatCalendarDate, formatDay, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { FilterBar, useUrlFilters } from "@/ui/filter-bar";
import { locationFilters } from "../location-filter";
import { dueText, invoiceZone, viewVariables, type InvoiceView } from "./invoice-model";
import { invoiceHref, invoicesViewHref } from "./invoice-paths";

const VIEWS: InvoiceView[] = ["overdue", "open", "drafts", "paid", "all"];

/** The invoices of one view, newest first, with the number of those that need attention on the views. */
export function InvoicesView({
  slug,
  view,
  due = null,
  locationId = null,
  choices = [],
  initial,
  counts,
  zone,
  locations,
  now,
}: {
  slug: string;
  view: InvoiceView;
  /** The day the open invoices are due, when the dashboard's Cash this week opened them (PILOT-F7.D17). */
  due?: string | null;
  /** The location of the list (#433). */
  locationId?: string | null;
  /** The locations the person may filter by. */
  choices?: readonly { id: string; name: string }[];
  initial: InvoicesQuery["invoices"];
  counts: { overdue: number; open: number; drafts: number };
  zone: string;
  /** The locations, whose zones set the due dates (#156). */
  locations: readonly { id: string; createdAt: string; timeZone: string }[];
  /** The time of the load, for days late. */
  now: number;
}) {
  const router = useRouter();
  const variables = useMemo(() => viewVariables(view, due, locationId), [view, due, locationId]);
  const definitions = useMemo(() => locationFilters(choices), [choices]);
  const filters = useUrlFilters(definitions);
  const pick = useCallback((result: InvoicesQuery) => result.invoices, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(InvoicesDocument, initial, variables, pick);
  const day = (value: string | null | undefined) => (value ? formatDay(value, zone) : "");

  const columns: Column<InvoiceRowFragment>[] = [
    { key: "number", header: t("invoices.number"), primary: true, cell: (invoice) => invoice.number ?? t("invoices.draft") },
    { key: "customer", header: t("invoices.customer"), cell: (invoice) => <AvatarName name={invoice.customer.displayName} /> },
    { key: "issued", header: t("invoices.issued"), cell: (invoice) => day(invoice.issuedAt) },
    { key: "due", header: t("invoices.due"), cell: (invoice) => dueText(invoice, invoiceZone(invoice, locations, zone), now) },
    { key: "status", header: t("invoices.status"), cell: (invoice) => <StatusBadge machine="invoice" state={invoice.status} /> },
    { key: "total", header: t("invoices.total"), numeric: true, cell: (invoice) => formatMoney(invoice.total.amount, invoice.total.currency) },
    { key: "balance", header: t("invoices.balance"), numeric: true, cell: (invoice) => formatMoney(invoice.balance.amount, invoice.balance.currency) },
  ];
  const count = (target: InvoiceView) => (target === "overdue" ? counts.overdue : target === "open" ? counts.open : target === "drafts" ? counts.drafts : null);

  return (
    <>
      <Tabs
        label={t("invoices.views")}
        value={view}
        items={VIEWS.map((target) => ({ key: target, label: t(`invoices.view.${target}`), href: invoicesViewHref(slug, target, locationId), count: count(target), tone: target === "overdue" ? ("danger" as const) : undefined }))}
      />
      {due && (
        <p className="my-3 flex flex-wrap items-center gap-x-3">
          <span className="font-medium">{t("invoices.dueOnDay", { date: formatCalendarDate(due) })}</span>
          <Link href={invoicesViewHref(slug, "open", locationId)} className="inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline hover:text-brand-hover lg:min-h-control">
            {t("invoices.allOpen")}
          </Link>
        </p>
      )}
      {definitions.length > 0 && <FilterBar state={filters} />}
      <DataTable
        caption={due ? t("invoices.dueOnDay", { date: formatCalendarDate(due) }) : t(`invoices.view.${view}`)}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={(invoice) => router.push(invoiceHref(slug, invoice.id))}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<FileText size={32} />} title={t("invoices.empty")} description={t("invoices.emptyHint")} />}
      />
    </>
  );
}
