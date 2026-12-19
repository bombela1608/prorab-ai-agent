"use client";

import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { InvoicesDocument, type InvoiceRowFragment, type InvoicesQuery } from "@/generated/graphql/staff";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { dueText, INVOICE_VIEWS, invoiceZone, VIEW_PARAM, type InvoiceView } from "./invoice-model";
import { invoiceHref, invoicesHref } from "./invoice-paths";

const VIEWS: InvoiceView[] = ["overdue", "open", "drafts", "paid", "all"];

/** The invoices of one view, newest first, with the number of those that need attention on the views. */
export function InvoicesView({
  slug,
  view,
  initial,
  counts,
  zone,
  locations,
  now,
}: {
  slug: string;
  view: InvoiceView;
  initial: InvoicesQuery["invoices"];
  counts: { overdue: number; open: number; drafts: number };
  zone: string;
  /** The locations, whose zones set the due dates (#156). */
  locations: readonly { id: string; createdAt: string; timeZone: string }[];
  /** The time of the load, for days late. */
  now: number;
}) {
  const router = useRouter();
  const variables = useMemo(() => INVOICE_VIEWS[view], [view]);
  const pick = useCallback((result: InvoicesQuery) => result.invoices, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(InvoicesDocument, initial, variables, pick);
  const day = (value: string | null | undefined) => (value ? new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "long", day: "numeric" }).format(new Date(value)) : "");

  const columns: Column<InvoiceRowFragment>[] = [
    { key: "number", header: t("invoices.number"), primary: true, cell: (invoice) => invoice.number ?? t("invoices.draft") },
    { key: "customer", header: t("invoices.customer"), cell: (invoice) => invoice.customer.displayName },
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
        items={VIEWS.map((target) => ({ key: target, label: t(`invoices.view.${target}`), href: `${invoicesHref(slug)}?${VIEW_PARAM}=${target}`, count: count(target) }))}
      />
      <DataTable
        caption={t(`invoices.view.${view}`)}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        onOpen={(invoice) => router.push(invoiceHref(slug, invoice.id))}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<FileText size={32} />} title={t("invoices.empty")} description={t("invoices.emptyHint")} />}
      />
    </>
  );
}
