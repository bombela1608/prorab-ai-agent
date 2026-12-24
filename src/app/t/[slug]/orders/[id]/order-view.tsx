"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { OrderConfirmDocument, OrderReleaseDocument, type OrderFilesQuery, type OrderPageQuery, type RecordTasksQuery } from "@/generated/graphql/staff";
import { DetailsPanel } from "@/ui/details-panel";
import { ActionButton } from "@/ui/action-button";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { useReadOnly, useShell } from "@/ui/data/shell";
import { useToast } from "@/ui/toast";
import { formatAddress, formatCalendarDate, formatMoment, formatMoney } from "@/ui/format";
import { hasPage } from "@/ui/menu";
import { hasMessage, t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { cn } from "@/ui/cn";
import { RECORD_SECTION, RECORD_SECTION_TITLE, RECORD_TABLE_HEAD } from "@/ui/record-section";
import { StatusBadge } from "@/ui/status-badge";
import { invoiceHref, newInvoiceHref } from "../../invoices/invoice-paths";
import { RecordPayment } from "../../payments/record-payment";
import { Steps } from "@/ui/steps";
import { NotesPanel } from "../../notes/notes-panel";
import { RecordTasks } from "../../tasks/record-tasks";
import { flowSteps, invoicedTotal, orderActions, type Order, type OrderAction } from "../order-actions";
import { ordersHref } from "../order-paths";
import { CancelDialog } from "./cancel-dialog";
import { HoldDialog, holdReasonText, ReworkDialog } from "./hold-dialog";
import { PlanVisitDrawer } from "./plan-visit-drawer";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

type File = OrderFilesQuery["attachments"]["nodes"][number];

/** Statuses in which a draft invoice can be made from the order. */
const INVOICEABLE = ["CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"];
/** A link that looks like a secondary button, as "Record payment" next to it. */
const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-4 font-semibold text-text hover:bg-surface-muted";
/** Pictures that browsers show. Others, such as HEIC from phones, are offered as files to download. */
const SHOWN_IMAGES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function FileItem({ file }: { file: File }) {
  const shown = SHOWN_IMAGES.has(file.file.mimeType) && file.file.downloadUrl;
  return (
    <li className="flex flex-col gap-1">
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- files come from their own short-lived links
        <img src={file.file.downloadUrl!} alt={file.file.name} className="h-32 w-full rounded-card border border-border object-cover" />
      ) : (
        <span className="flex h-32 items-center justify-center rounded-card border border-border bg-surface-muted text-sm text-text-muted">{t("orders.fileNotShown")}</span>
      )}
      {file.file.downloadUrl ? (
        <a href={file.file.downloadUrl} download={file.file.name} className="text-sm text-brand underline">
          {t("orders.download", { name: file.file.name })}
        </a>
      ) : (
        <span className="text-sm">{file.file.name}</span>
      )}
      <span className="text-sm text-text-muted">{file.addedBy.name}</span>
    </li>
  );
}

export function OrderView({
  slug,
  data,
  files,
  tasks,
  now,
  planNow = null,
}: {
  slug: string;
  data: OrderPageQuery;
  files: File[];
  tasks: RecordTasksQuery["tasks"] | null;
  now: number;
  /** Set when the page was opened to plan the visit at once: the address of the order without that request. */
  planNow?: string | null;
}) {
  const order = data.order as Order;
  const zone = order.location.timeZone;
  const router = useRouter();
  const run = useRunChange();
  const shell = useShell();
  const readOnly = useReadOnly();
  const can = (permission: string) => !readOnly && shell.permissions.includes(permission);
  const [dialog, setDialog] = useState<OrderAction | null>(null);
  const reload = () => router.refresh();
  // "Record payment", the same dialog as on the invoice and the customer (MVP-F9).
  const [paying, setPaying] = useState(false);
  const toast = useToast();
  // An order is billed from its confirmation on, also before its visit is finished (#235). The completed order gets its
  // draft for the rest by itself; this is for a deposit, a phone job or materials, and for a new draft after a void one.
  const canInvoice = can("invoice.manage") && INVOICEABLE.includes(order.status) && order.lines.some((line) => !line.isBilled);
  const invoiced = invoicedTotal(order.invoices);
  const canPay = can("payment.collect") && !["CANCELLED", "CLOSED", "REQUESTED"].includes(order.status) && BigInt(order.balance.amount) > BigInt(0);
  const { main, menu } = orderActions(order, can);
  // Opened to plan the visit: the dialog opens once, and the address drops the request, so a reload does not open it again.
  const [planOpened, setPlanOpened] = useState(false);
  if (planNow && !planOpened) {
    setPlanOpened(true);
    if (main?.kind === "planVisit") setDialog(main);
  }
  useEffect(() => {
    if (planNow) router.replace(planNow, { scroll: false });
  }, [planNow, router]);
  const base = `/t/${encodeURIComponent(slug)}`;
  const customerLink = hasPage(slug, "/customers", (permission) => shell.permissions.includes(permission));

  const mainButton =
    main?.kind === "confirm" ? (
      <ActionButton tone="primary" run={(key) => run(OrderConfirmDocument, { id: order.id, version: order.version }, "orderConfirm", key)} successMessage={t("orders.confirmed", { number: order.number })} onDone={reload} onReload={reload}>
        {t("orders.action.confirm")}
      </ActionButton>
    ) : main?.kind === "release" ? (
      <ActionButton
        tone="primary"
        run={(key) => run(OrderReleaseDocument, { id: order.id, version: order.version }, "orderRelease", key)}
        successMessage={t("orders.hold.released", { number: order.number })}
        onDone={reload}
        onReload={reload}
      >
        {t("orders.action.release")}
      </ActionButton>
    ) : main?.kind === "rework" ? (
      <Button tone="primary" onClick={() => setDialog(main)}>
        {t("orders.action.rework")}
      </Button>
    ) : main ? (
      <Button tone="primary" onClick={() => setDialog(main)}>
        {t(main.kind === "planReturn" ? "orders.action.planReturn" : "orders.action.planVisit")}
      </Button>
    ) : null;
  const more = menu.map((action) => ({
    label: t(action.kind === "hold" ? "orders.action.hold" : "orders.action.cancel"),
    onSelect: () => setDialog(action),
    disabledReason: (action.kind === "cancel" || action.kind === "hold") && action.disabledReason ? t("orders.visitRunning") : undefined,
  }));
  const events = data.history.nodes;

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={ordersHref(slug)} className="text-brand underline">
          {t("orders.backToList")}
        </Link>
      </p>
      <PageHeader title={order.name ? t("orders.headingNamed", { number: order.number, name: order.name }) : t("orders.heading", { number: order.number })} status={<StatusBadge machine="salesOrder" state={order.status} />} actions={mainButton} more={more} />
      <div className="mb-6" data-tour={TOUR_TARGET.orderSteps}>
        <Steps label={t("orders.flow")} steps={flowSteps(order.status, events.filter((entry) => entry.subjectType === "SALES_ORDER").map((entry) => entry.to))} />
      </div>
      {order.status === "REQUESTED" && order.expiresAt && <Callout tone="warning" className="mb-4">{t("orders.expires", { time: formatMoment(order.expiresAt, zone) })}</Callout>}
      {order.status === "CANCELLED" && order.cancelReason && <Callout tone="info" className="mb-4">{t("orders.cancelledBecause", { reason: order.cancelReason })}</Callout>}
      {order.status === "ON_HOLD" && order.holdReason && <Callout tone="warning" className="mb-4">{t("orders.hold.onHold", { reason: holdReasonText(order.holdReason) })}</Callout>}
      {menu.some((action) => action.kind === "cancel" && action.disabledReason) && <Callout tone="info" className="mb-4">{t("orders.visitRunning")}</Callout>}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <section aria-labelledby="order-lines" className={RECORD_SECTION}>
            <h2 id="order-lines" className={RECORD_SECTION_TITLE}>
              {t("orders.lines")}
            </h2>
            <table className="w-full text-left">
              <thead>
                <tr className={RECORD_TABLE_HEAD}>
                  <th scope="col">{t("orders.item")}</th>
                  <th scope="col">{t("orders.quantity")}</th>
                  <th scope="col">{t("orders.done")}</th>
                  <th scope="col" className="text-right">
                    {t("orders.total")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {order.lines.map((line) => (
                  <tr key={line.id} className="border-t border-border">
                    <td className="py-3 font-medium">{line.description}</td>
                    <td className="tabular-nums">{line.quantity}</td>
                    <td className="tabular-nums">{line.fulfilledQuantity}</td>
                    <td className="text-right font-semibold tabular-nums">{formatMoney(line.total.amount, line.total.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section aria-labelledby="order-visits" className={RECORD_SECTION}>
            <h2 id="order-visits" className={RECORD_SECTION_TITLE}>
              {t("orders.visits")}
            </h2>
            {order.appointments.length === 0 ? (
              <p className="text-text-muted">{t("orders.noVisits")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {[...order.appointments]
                  .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
                  .map((visit) => (
                    <li key={visit.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {formatMoment(visit.startsAt, zone)}–{formatMoment(visit.endsAt, zone).split(", ").at(-1)}
                      </span>
                      <StatusBadge machine="appointment" state={visit.status} />
                      <span className="text-text-muted">
                        {[visit.assignees.map((employee) => employee.fullName).join(", "), visit.status === "HELD" && visit.holdExpiresAt ? t("orders.heldUntil", { time: formatMoment(visit.holdExpiresAt, zone) }) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="order-files" className={RECORD_SECTION}>
            <h2 id="order-files" className={RECORD_SECTION_TITLE}>
              {t("orders.files")}
            </h2>
            {files.length === 0 ? (
              <p className="text-text-muted">{t("orders.noFiles")}</p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {files.map((file) => (
                  <FileItem key={file.id} file={file} />
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="order-notes" className={RECORD_SECTION}>
            <h2 id="order-notes" className={RECORD_SECTION_TITLE}>
              {t("notes.title")}
            </h2>
            <NotesPanel subject={{ type: "SALES_ORDER", id: order.id }} notes={data.notes.nodes} timeZone={data.tenant.timeZone} onAdded={reload} />
          </section>
          {tasks && (
            <section aria-labelledby="order-tasks">
              <h2 id="order-tasks" className={RECORD_SECTION_TITLE}>
                {t("tasks.title")}
              </h2>
              <RecordTasks slug={slug} subject={{ type: "SALES_ORDER", id: order.id }} initial={tasks} zone={data.tenant.timeZone} now={now} />
            </section>
          )}
        </div>
        <DetailsPanel>
          <dl className={cn(RECORD_SECTION, "grid gap-3")}>
            <div>
              <dt className="text-sm text-text-muted">{t("orders.customer")}</dt>
              <dd className="font-medium">
                {customerLink ? (
                  <Link href={`${base}/customers/${encodeURIComponent(order.customer.id)}`} className="text-brand underline">
                    {order.customer.displayName}
                  </Link>
                ) : (
                  order.customer.displayName
                )}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">{t("orders.address")}</dt>
              <dd>{order.address ? formatAddress(order.address.address) : t("orders.atLocation", { name: order.location.name })}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">{t("orders.total")}</dt>
              <dd className="text-lg font-bold tracking-heading tabular-nums">{formatMoney(order.total.amount, order.total.currency)}</dd>
            </div>
            {invoiced !== null && invoiced !== BigInt(order.total.amount) && (
              // The invoice bills what was done, which may differ from what was ordered (#252).
              <div>
                <dt className="text-sm text-text-muted">{t("orders.invoiced")}</dt>
                <dd className="text-lg font-bold tracking-heading tabular-nums">{formatMoney(invoiced, order.total.currency)}</dd>
              </div>
            )}
            <div>
              <dt className="text-sm text-text-muted">{t("orders.balance")}</dt>
              <dd className="text-lg font-bold tracking-heading tabular-nums">{formatMoney(order.balance.amount, order.balance.currency)}</dd>
            </div>
          </dl>
          <section aria-labelledby="order-money" className={RECORD_SECTION}>
            <h2 id="order-money" className={RECORD_SECTION_TITLE}>
              {t("orders.money")}
            </h2>
            {(canInvoice || canPay) && (
              <div className="mb-3 flex flex-wrap gap-2">
                {canInvoice && (
                  <Link href={newInvoiceHref(slug, { order: order.id })} className={LINK_BUTTON}>
                    {t("orders.createInvoice")}
                  </Link>
                )}
                {canPay && <Button onClick={() => setPaying(true)}>{t("payments.record")}</Button>}
              </div>
            )}
            {order.invoices.length === 0 && order.payments.length === 0 ? (
              <p className="text-text-muted">{t("orders.noMoney")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {order.invoices.map((invoice) => (
                  <li key={invoice.id} className="flex flex-wrap items-center gap-2">
                    <Link href={invoiceHref(slug, invoice.id)} className="text-brand underline">
                      {invoice.number ?? t("customers.draft")}
                    </Link>
                    {/* A draft has no number, so its link already says "Draft". */}
                    {invoice.number && <StatusBadge machine="invoice" state={invoice.status} />}
                    <span className="text-text-muted">{formatMoney(invoice.total.amount, invoice.total.currency)}</span>
                  </li>
                ))}
                {order.payments.map((payment) => (
                  <li key={payment.id} className="flex flex-wrap items-center gap-2">
                    <span>{t("orders.payment", { amount: formatMoney(payment.amount.amount, payment.amount.currency) })}</span>
                    <StatusBadge machine="payment" state={payment.status} />
                    <span className="text-text-muted">{formatCalendarDate(payment.receivedOn)}</span>
                    {payment.note && <span className="text-text-muted">{payment.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="order-history" className={RECORD_SECTION}>
            <h2 id="order-history" className={RECORD_SECTION_TITLE}>
              {t("orders.history")}
            </h2>
            <ol className="flex flex-col gap-2">
              {events.map((entry) => {
                // A change of a visit of the order, such as a move or "On my way", names its event (#254).
                const key = entry.subjectType === "APPOINTMENT" ? `orders.visitEvent.${entry.event}` : `status.salesOrder.${entry.to.toUpperCase()}`;
                return (
                  <li key={entry.id}>
                    <p className="font-medium">{hasMessage(key) ? t(key) : entry.to}</p>
                    {entry.reason && <p className="text-sm">{entry.reason}</p>}
                    <p className="text-sm text-text-muted">
                      {entry.actor.name} · {formatMoment(entry.occurredAt, zone)}
                    </p>
                  </li>
                );
              })}
            </ol>
          </section>
        </DetailsPanel>
      </div>
      {dialog?.kind === "cancel" && (
        <CancelDialog
          order={order}
          can={can}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog?.kind === "hold" && (
        <HoldDialog
          order={order}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast({ tone: "success", message: t("orders.hold.done", { number: order.number }) });
            reload();
          }}
        />
      )}
      {dialog?.kind === "rework" && (
        <ReworkDialog
          order={order}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast({ tone: "success", message: t("orders.rework.done", { number: order.number }) });
            reload();
          }}
        />
      )}
      {(dialog?.kind === "planVisit" || dialog?.kind === "planReturn") && (
        <PlanVisitDrawer
          order={order}
          followUpOfId={dialog.kind === "planReturn" ? dialog.followUpOfId : null}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {paying && (
        <RecordPayment
          customer={{ id: order.customer.id, name: order.customer.displayName }}
          currency={order.balance.currency}
          zone={data.tenant.timeZone}
          order={{ id: order.id, number: order.number, balance: order.balance.amount }}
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
