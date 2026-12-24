"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClient } from "urql";
import { CustomerArchiveDocument, CustomerTimelineDocument, type CustomerInvoicesQuery, type CustomerOrdersQuery, type CustomerPageQuery, type RecordTasksQuery } from "@/generated/graphql/staff";
import { DetailsPanel } from "@/ui/details-panel";
import { ActivityFeed, type ActivityItem } from "@/ui/activity-feed";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { invoiceHref } from "../../invoices/invoice-paths";
import { RecordPayment } from "../../payments/record-payment";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { useCan, useCanForAll, usePermissions, useReadOnly } from "@/ui/data/shell";
import { contactText, formatAddress, formatDay, formatMoment, formatMoney } from "@/ui/format";
import { hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { useToast } from "@/ui/toast";
import { RECORD_SECTION, RECORD_SECTION_TITLE } from "@/ui/record-section";
import { NotesPanel } from "../../notes/notes-panel";
import { RecordTasks } from "../../tasks/record-tasks";
import { newOrderHref, orderHref } from "../../orders/order-paths";
import { newQuoteHref } from "../../quotes/quote-paths";
import { CustomerDrawer, type Customer } from "../customer-form";
import { CustomerMerge } from "./customer-merge";
import { customerHref, customersHref, TAB_PARAM, type CustomerTab } from "../customer-paths";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

type Timeline = CustomerPageQuery["customerTimeline"];
type Order = CustomerOrdersQuery["orders"]["nodes"][number];
type Invoice = CustomerInvoicesQuery["invoices"]["nodes"][number];

/** The pages of the records on the timeline, once they exist. */
const SUBJECT_PATHS: Record<string, string> = { LEAD: "/leads", SALES_ORDER: "/orders", INVOICE: "/invoices" };

export function CustomerView({
  slug,
  tab,
  data,
  orders,
  invoices,
  tasks,
  now,
}: {
  slug: string;
  tab: CustomerTab;
  data: CustomerPageQuery;
  orders: CustomerOrdersQuery["orders"] | null;
  invoices: CustomerInvoicesQuery["invoices"] | null;
  /** The open tasks of the customer, or null for a person who may not read tasks. */
  tasks: RecordTasksQuery["tasks"] | null;
  now: number;
}) {
  const customer = data.customer as Customer;
  const credit = data.customer?.credit ?? null;
  const { timeZone, country } = data.tenant;
  const router = useRouter();
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();
  const readOnly = useReadOnly();
  const canManage = useCan("customer.manage") && !readOnly;
  // Merging needs the range "all" (PILOT-B9): a person with the range "own" does not see it.
  const canMerge = useCanForAll("customer.manage") && !readOnly;
  const can = usePermissions();
  const base = `/t/${encodeURIComponent(slug)}`;
  const pageOf = (path: string) => hasPage(slug, path, can);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [merging, setMerging] = useState(false);
  const [timeline, setTimeline] = useState<Timeline>(data.customerTimeline);
  // The server sends a new first page after each change and each tab: show it, and drop older pages loaded before.
  const [timelineFrom, setTimelineFrom] = useState(data.customerTimeline);
  if (timelineFrom !== data.customerTimeline) {
    setTimelineFrom(data.customerTimeline);
    setTimeline(data.customerTimeline);
  }
  const [loadingOlder, setLoadingOlder] = useState(false);
  const reload = () => router.refresh();
  // "Record payment", the same dialog as on the invoice and the order (MVP-F9).
  const [paying, setPaying] = useState(false);
  const canPay = can("payment.collect") && !readOnly && BigInt(customer.balance.amount) > BigInt(0);

  const tabHref = (key: CustomerTab) => (key === "timeline" ? customerHref(slug, customer.id) : `${customerHref(slug, customer.id)}?${TAB_PARAM}=${key}`);
  const tabs = [
    { key: "timeline" as const, label: t("customers.tabs.timeline"), href: tabHref("timeline") },
    ...(orders ? [{ key: "orders" as const, label: t("customers.tabs.orders"), href: tabHref("orders"), count: orders.totalCount }] : []),
    ...(invoices ? [{ key: "invoices" as const, label: t("customers.tabs.invoices"), href: tabHref("invoices"), count: invoices.totalCount }] : []),
    { key: "notes" as const, label: t("customers.tabs.notes"), href: tabHref("notes"), count: data.notes.nodes.length },
    ...(tasks ? [{ key: "tasks" as const, label: t("customers.tabs.tasks"), href: tabHref("tasks"), count: tasks.nodes.length }] : []),
  ];
  const shown = tabs.some((entry) => entry.key === tab) ? tab : "timeline";

  const items: ActivityItem[] = timeline.nodes.map((entry) => {
    const path = SUBJECT_PATHS[entry.subject.type];
    const href = path && pageOf(path) ? `${base}${path}/${encodeURIComponent(entry.subject.id)}` : null;
    return {
      id: entry.id,
      title: entry.title,
      meta: `${entry.actor.name} · ${formatMoment(entry.occurredAt, timeZone)}`,
      subject: entry.subject.type === "CUSTOMER" ? null : { label: entry.subject.label, href },
    };
  });

  const loadOlder = async () => {
    setLoadingOlder(true);
    const result = await client.query(CustomerTimelineDocument, { id: customer.id, after: timeline.pageInfo.endCursor }, { requestPolicy: "network-only" }).toPromise();
    setLoadingOlder(false);
    if (!result.data) return toast({ tone: "danger", message: t("errors.internal") });
    const page = result.data.customerTimeline;
    setTimeline((current) => ({ nodes: [...current.nodes, ...page.nodes], pageInfo: page.pageInfo }));
  };

  const archive = async () => {
    const outcome = await run(CustomerArchiveDocument, { id: customer.id, version: customer.version }, "customerArchive", newKey());
    setArchiving(false);
    if (outcome.kind === "ok") {
      toast({ tone: "success", message: t("customers.archived", { name: customer.displayName }) });
      return router.push(customersHref(slug));
    }
    const failure = describeFailure(outcome);
    toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.conflictTitle") });
    reload();
  };

  const newOrderLink = can("order.manage") ? newOrderHref(slug, { customer: customer.id }) : null;
  const newOrder = newOrderLink ? (
    <Link href={newOrderLink} className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill bg-brand px-4 font-semibold text-on-brand">
      {t("customers.newOrder")}
    </Link>
  ) : null;

  // A quote starts from the customer (PILOT-F4), once the quotes are in the menu.
  const newQuote =
    can("quote.manage") && pageOf("/quotes") ? (
      <Link href={newQuoteHref(slug, customer.id)} className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-4 font-semibold text-text hover:bg-surface-muted">
        {t("quotes.newQuote")}
      </Link>
    ) : null;

  const orderColumns: Column<Order>[] = [
    { key: "number", header: t("customers.orderNumber"), primary: true, cell: (order) => (pageOf("/orders") ? <Link href={orderHref(slug, order.id)} className="font-medium underline-offset-2 hover:underline">{order.number}</Link> : order.number) },
    { key: "status", header: t("customers.status"), cell: (order) => <StatusBadge machine="salesOrder" state={order.status} /> },
    { key: "date", header: t("customers.created"), cell: (order) => formatDay(order.createdAt, timeZone) },
    { key: "total", header: t("customers.total"), numeric: true, cell: (order) => formatMoney(order.total.amount, order.total.currency) },
  ];
  const invoiceColumns: Column<Invoice>[] = [
    { key: "number", header: t("customers.invoiceNumber"), primary: true, cell: (invoice) => invoice.number ?? t("customers.draft") },
    { key: "status", header: t("customers.status"), cell: (invoice) => <StatusBadge machine="invoice" state={invoice.status} /> },
    { key: "due", header: t("customers.due"), cell: (invoice) => (invoice.dueAt ? formatDay(invoice.dueAt, timeZone) : "—") },
    { key: "total", header: t("customers.total"), numeric: true, cell: (invoice) => formatMoney(invoice.total.amount, invoice.total.currency) },
    { key: "balance", header: t("customers.balance"), numeric: true, cell: (invoice) => formatMoney(invoice.balance.amount, invoice.balance.currency) },
  ];

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={customersHref(slug)} className="text-brand underline">
          {t("customers.backToList")}
        </Link>
      </p>
      <PageHeader
        title={customer.displayName}
        status={<StatusBadge machine="customer" state={customer.kind} label={t(`customers.kind.${customer.kind}`)} />}
        actions={
          <>
            {canPay && <Button onClick={() => setPaying(true)}>{t("payments.record")}</Button>}
            {newQuote}
            {newOrder}
          </>
        }
        more={
          canManage
            ? [
                { label: t("customers.edit"), onSelect: () => setEditing(true) },
                ...(canMerge ? [{ label: t("customers.merge.open"), onSelect: () => setMerging(true) }] : []),
                { label: t("customers.archive"), onSelect: () => setArchiving(true) },
              ]
            : []
        }
      />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <DetailsPanel>
          <section aria-labelledby="customer-contacts" className={RECORD_SECTION}>
            <h2 id="customer-contacts" className={RECORD_SECTION_TITLE}>
              {t("customers.contacts")}
            </h2>
            {customer.contacts.length === 0 ? (
              <p className="text-text-muted">{t("customers.noContacts")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {customer.contacts.map((contact) => (
                  <li key={contact.id}>
                    <a href={contact.kind === "PHONE" ? `tel:${contact.value}` : contact.kind === "EMAIL" ? `mailto:${contact.value}` : undefined} className="font-medium text-brand underline">
                      {contactText(contact)}
                    </a>
                    <p className="text-sm text-text-muted">{[t(`customers.kind.${contact.kind}`), contact.isPrimary ? t("customers.primary") : null].filter(Boolean).join(" · ")}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="customer-addresses" className={RECORD_SECTION}>
            <h2 id="customer-addresses" className={RECORD_SECTION_TITLE}>
              {t("customers.addresses")}
            </h2>
            {customer.addresses.length === 0 ? (
              <p className="text-text-muted">{t("customers.noAddresses")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {customer.addresses.map((entry) => (
                  <li key={entry.id}>
                    <p className="font-medium">{formatAddress(entry.address)}</p>
                    <p className="text-sm text-text-muted">{[entry.label, entry.accessNotes].filter(Boolean).join(" · ")}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {customer.owner && (
            <section aria-labelledby="customer-owner" className={RECORD_SECTION}>
              <h2 id="customer-owner" className={RECORD_SECTION_TITLE}>
                {t("customers.owner")}
              </h2>
              <p>{customer.owner.name}</p>
            </section>
          )}
          <dl className="grid grid-cols-3 gap-3 rounded-card border border-border bg-surface p-5 shadow-card">
            {[
              [t("customers.orders"), orders ? String(orders.totalCount ?? orders.nodes.length) : "—"],
              [t("customers.spent"), formatMoney(customer.lifetimeValue.amount, customer.lifetimeValue.currency)],
              [t("customers.balance"), formatMoney(customer.balance.amount, customer.balance.currency)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-text-muted">{label}</dt>
                <dd className="text-xl font-bold tracking-heading tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {/* Credit (PILOT-F5): only when there is some, and only to a person who may read payments, as the API gives zero to others. */}
          {can("payment.read") && credit && BigInt(credit.amount) > BigInt(0) && (
            <div role="group" aria-labelledby="customer-credit" className="rounded-card border border-border p-3">
              <p id="customer-credit" className="text-sm text-text-muted">
                {t("customers.credit")}
              </p>
              <p className="text-lg font-semibold">{formatMoney(credit.amount, credit.currency)}</p>
              <p className="text-sm text-text-muted">{t("customers.creditHint")}</p>
            </div>
          )}
        </DetailsPanel>
        <div data-tour={TOUR_TARGET.customerHistory}>
          <Tabs label={t("customers.views")} items={tabs} value={shown} />
          {shown === "timeline" && <ActivityFeed items={items} empty={t("customers.noHistory")} hasOlder={timeline.pageInfo.hasNextPage} loadingOlder={loadingOlder} onLoadOlder={() => void loadOlder()} />}
          {shown === "orders" && orders && <DataTable caption={t("customers.tabs.orders")} columns={orderColumns} rows={orders.nodes} empty={<p className="text-text-muted">{t("customers.noOrders")}</p>} />}
          {shown === "invoices" && invoices && (
            <DataTable
              caption={t("customers.tabs.invoices")}
              columns={invoiceColumns}
              rows={invoices.nodes}
              onOpen={(invoice) => router.push(invoiceHref(slug, invoice.id))}
              empty={<p className="text-text-muted">{t("customers.noInvoices")}</p>}
            />
          )}
          {shown === "tasks" && tasks && <RecordTasks slug={slug} subject={{ type: "CUSTOMER", id: customer.id }} initial={tasks} zone={timeZone} now={now} />}
          {shown === "notes" && <NotesPanel subject={{ type: "CUSTOMER", id: customer.id }} notes={data.notes.nodes} timeZone={timeZone} onAdded={reload} />}
        </div>
      </div>
      {editing && (
        <CustomerDrawer
          slug={slug}
          customer={customer}
          country={country}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            toast({ tone: "success", message: t("customers.saved", { name: saved.displayName }) });
            reload();
          }}
        />
      )}
      {merging && (
        <CustomerMerge
          current={customer}
          currentOrders={orders ? (orders.totalCount ?? orders.nodes.length) : null}
          canReadOrders={orders !== null}
          onClose={() => setMerging(false)}
          onMerged={(targetId) => {
            setMerging(false);
            if (targetId === customer.id) reload();
            else router.push(customerHref(slug, targetId));
          }}
        />
      )}
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        title={t("customers.archiveTitle", { name: customer.displayName })}
        consequence={t("customers.archiveConsequence")}
        confirmLabel={t("customers.archive")}
        destructive
        onConfirm={() => void archive()}
      />
      {paying && (
        <RecordPayment
          customer={{ id: customer.id, name: customer.displayName }}
          currency={customer.balance.currency}
          zone={timeZone}
          onClose={() => setPaying(false)}
          onRecorded={() => {
            setPaying(false);
            toast({ tone: "success", message: t("payments.recordedToast") });
            reload();
          }}
        />
      )}
    </>
  );
}
