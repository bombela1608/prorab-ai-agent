"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  CreditNoteIssueDocument,
  InvoiceDiscardDocument,
  InvoiceIssueDocument,
  InvoiceSendDocument,
  InvoiceVoidDocument,
  InvoiceWriteOffDocument,
  PaymentRefundDocument,
  type InvoicePageQuery,
  type RecordTasksQuery,
} from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { useCan } from "@/ui/data/shell";
import { Dialog } from "@/ui/dialog";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { rateToPercent } from "@/modules/catalog/rules";
import { ISSUED_STATUSES, REFUNDABLE_PAYMENT_STATUSES } from "@/modules/finance/rules";
import { formatAddress, formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { RECORD_NUMBER, RECORD_SECTION, RECORD_SECTION_TITLE, RECORD_SUMMARY, RECORD_TABLE_HEAD } from "@/ui/record-section";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { contactLines, DUE_DAYS, dueOnIssue, dueText, invoiceZone, issuePreview, locationOf, mainEmail, paidOn, type Invoice } from "../invoice-model";
import { newInvoiceHref } from "../invoice-paths";
import { RecordPayment, TakeBack } from "../../payments/record-payment";
import { RecordTasks } from "../../tasks/record-tasks";
import { creditedOf, creditNoteMax, PROVIDER_METHODS, refundable } from "../money-back";
import { DraftEditor } from "./draft-editor";
import { TOUR_TARGET } from "@/app/demo/tour-targets";
import { CreditNoteDialog, RefundDialog, WriteOffDialog } from "./money-back-dialogs";

/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;

type Can = { manage: boolean; issue: boolean; void: boolean; order: boolean; customer: boolean; locations: boolean; collect: boolean; refund: boolean; payments: boolean };
type Location = { id: string; name: string; address?: { line1: string; line2?: string | null; city: string; region?: string | null; postalCode?: string | null } | null } | null;

/** "Issue and send": the final document drawn by the page, the money taken before, the address and the due date. */
function IssueDialog({
  slug,
  data,
  invoice,
  now,
  onClose,
  onIssued,
}: {
  slug: string;
  data: InvoicePageQuery;
  invoice: Invoice;
  now: number;
  onClose: () => void;
  onIssued: (number: string) => void;
}) {
  const run = useRunChange();
  const preview = issuePreview(invoice);
  // The discount column shows only when a line has one, as on the PDF (#251).
  const previewDiscounts = preview.lines.some((line) => BigInt(line.discount?.amount ?? 0) > BigInt(0));
  const email = mainEmail(invoice.customer);
  const location = locationOf(invoice, data.locations.nodes) as Location;
  const money = (cents: bigint) => formatMoney(cents, data.tenant.currency);
  // Only who may change locations is sent to their settings (#156).
  const canFixAddress = useCan("location.manage");
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("invoices.issueTitle", { customer: invoice.customer.displayName })}
      actions={
        <>
          <Button onClick={onClose}>{t("invoices.cancel")}</Button>
          {location?.address && (
            <ActionButton tone="primary" run={(key) => run(InvoiceIssueDocument, { id: invoice.id, version: invoice.version }, "invoiceIssue", key)} onDone={(record) => onIssued((record as { number?: string | null } | null)?.number ?? "")}>
              {email ? t("invoices.issueAndSend") : t("invoices.issue")}
            </ActionButton>
          )}
        </>
      }
    >
      {!location?.address ? (
        <Callout tone="warning" action={canFixAddress ? <Link href={`/t/${encodeURIComponent(slug)}/settings/locations`}>{t("invoices.addAddress")}</Link> : undefined}>
          {t("invoices.addressMissing", { location: location?.name ?? "" })}
        </Callout>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <p className="font-semibold">{data.tenant.legalName}</p>
            <p className="text-text-muted">{formatAddress(location.address)}</p>
            {contactLines(data.settings).map((line) => (
              <p key={line} className="text-text-muted">
                {line}
              </p>
            ))}
          </div>
          <table className="w-full text-left">
            <thead>
              <tr className="text-text-muted">
                <th scope="col">{t("invoices.item")}</th>
                <th scope="col" className="text-right">
                  {t("invoices.quantity")}
                </th>
                <th scope="col" className="text-right">
                  {t("invoices.price")}
                </th>
                {previewDiscounts && (
                  <th scope="col" className="text-right">
                    {t("invoices.discount")}
                  </th>
                )}
                <th scope="col" className="text-right">
                  {t("invoices.tax")}
                </th>
                <th scope="col" className="text-right">
                  {t("invoices.lineTotal")}
                </th>
              </tr>
            </thead>
            <tbody>
              {preview.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.description}</td>
                  <td className="text-right">{line.quantity}</td>
                  <td className="text-right">{money(BigInt(line.unitPrice.amount))}</td>
                  {previewDiscounts && <td className="text-right">{BigInt(line.discount?.amount ?? 0) > BigInt(0) ? `−${money(BigInt(line.discount!.amount))}` : ""}</td>}
                  <td className="text-right">{money(line.tax)}</td>
                  <td className="text-right">{money(line.gross)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto grid grid-cols-[auto_auto] gap-x-6 gap-y-1">
            <dt>{t("invoices.total")}</dt>
            <dd className="text-right font-semibold">{money(preview.total)}</dd>
            {preview.paid > BigInt(0) && (
              <>
                <dt>{t("invoices.alreadyPaid")}</dt>
                <dd className="text-right">{money(preview.paid)}</dd>
                <dt>{t("invoices.balance")}</dt>
                <dd className="text-right font-semibold">{money(preview.balance)}</dd>
              </>
            )}
          </dl>
          {email ? (
            <p>
              {t("invoices.sendTo")}: <span className="font-semibold">{email}</span>
            </p>
          ) : (
            <p>{t("invoices.noEmail")}</p>
          )}
          <p>
            {t("invoices.dueIn", { days: DUE_DAYS })}: <span className="font-semibold">{dueOnIssue(invoiceZone(invoice, data.locations.nodes, data.tenant.timeZone), now)}</span>
          </p>
          <Callout tone="warning">{t("invoices.cannotUndo")}</Callout>
        </div>
      )}
    </Dialog>
  );
}

/** "Send again" asks for the address; the customer's main email is suggested. */
function SendDialog({ invoice, onClose, onSent }: { invoice: Invoice; onClose: () => void; onSent: (email: string) => void }) {
  const run = useRunChange();
  const schema = useMemo(() => z.object({ email: z.string().trim().email(t("errors.email")) }), []);
  // The worker sends the email and only then stores `sentTo`, so the message names the address that was typed in.
  const typed = useRef("");
  const submit = useCallback(
    (values: { email: string }, attempt: Attempt) => {
      typed.current = values.email.trim();
      return run(InvoiceSendDocument, { id: invoice.id, email: typed.current }, "invoiceSend", attempt.key);
    },
    [run, invoice.id],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("invoices.sendTitle")}>
      <Form
        id={`send-${invoice.id}`}
        schema={schema}
        defaultValues={{ email: invoice.sentTo ?? mainEmail(invoice.customer) ?? "" }}
        submit={submit}
        onSaved={() => onSent(typed.current)}
        submitLabel={t("invoices.sendAgain")}
        secondaryActions={<Button onClick={onClose}>{t("invoices.cancel")}</Button>}
      >
        <TextField name="email" label={t("invoices.email")} type="email" required />
      </Form>
    </Dialog>
  );
}

/** Voiding asks for the reason. */
function VoidDialog({ invoice, onClose, onVoided }: { invoice: Invoice; onClose: () => void; onVoided: () => void }) {
  const run = useRunChange();
  const schema = useMemo(() => z.object({ reason: z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) }), []);
  const submit = useCallback(
    (values: { reason: string }, attempt: Attempt) =>
      run(InvoiceVoidDocument, { id: invoice.id, reason: values.reason.trim(), version: attempt.version }, "invoiceVoid", attempt.key),
    [run, invoice.id],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("invoices.voidTitle", { number: invoice.number ?? "" })}
      description={t("invoices.voidConsequence")}
      destructive
    >
      <Form
        id={`void-${invoice.id}`}
        schema={schema}
        defaultValues={{ reason: "" }}
        version={invoice.version}
        submit={submit}
        onSaved={onVoided}
        submitLabel={t("invoices.void")}
        secondaryActions={<Button onClick={onClose}>{t("invoices.cancel")}</Button>}
      >
        <TextField name="reason" label={t("invoices.voidReason")} multiline required />
      </Form>
    </Dialog>
  );
}

/** One invoice with its document, money and sending, and the steps its status allows for this person. */
type OrderFile = { id: string; file: { id: string; name: string; mimeType: string; downloadUrl?: string | null } };

/**
 * The money under the lines, as the API gives it (#357): the discounts already in the lines, the subtotal, the tax of
 * each rate, the total, what was paid and what is left. The PDF shows the same rows.
 */
function InvoiceTotals({ invoice, money }: { invoice: Invoice; money: (amount: string) => string }) {
  const rows: [string, string, boolean?][] = [
    ...(BigInt(invoice.discount.amount) > BigInt(0) ? [[t("invoices.lineDiscounts"), `−${money(invoice.discount.amount)}`] as [string, string]] : []),
    [t("invoices.subtotal"), money(invoice.subtotal.amount)],
    ...(invoice.taxes.length > 0
      ? invoice.taxes.map((entry) => [t("invoices.taxAt", { rate: rateToPercent(entry.rate) }), money(entry.amount.amount)] as [string, string])
      : [[t("invoices.tax"), money(invoice.tax.amount)] as [string, string]]),
    [t("invoices.total"), money(invoice.total.amount), true],
    [t("invoices.paid"), money(invoice.paid.amount)],
    [t("invoices.balance"), money(invoice.balance.amount), true],
  ];
  return (
    <dl aria-label={t("invoices.totals")} className="mt-3 ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-border pt-3">
      {rows.map(([term, value, strong]) => (
        <div key={term} className="contents">
          <dt className={strong ? "font-semibold" : "text-text-muted"}>{term}</dt>
          <dd className={strong ? "text-right font-semibold" : "text-right"}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function InvoiceView({
  slug,
  data,
  can,
  now,
  files = [],
  tasks = null,
}: {
  slug: string;
  data: InvoicePageQuery;
  can: Can;
  now: number;
  files?: OrderFile[];
  /** The open tasks of the invoice, or null for a person who may not read tasks. */
  tasks?: RecordTasksQuery["tasks"] | null;
}) {
  const invoice = data.invoice!;
  const router = useRouter();
  const run = useRunChange();
  const toast = useToast();
  const [dialog, setDialog] = useState<"issue" | "send" | "void" | "pay" | "creditNote" | "writeOff" | null>(null);
  // The payment whose refund dialog is open (PILOT-F5).
  const [refunding, setRefunding] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const reload = () => router.refresh();
  const done = (message: string) => () => {
    setDialog(null);
    toast({ tone: "success", message });
    reload();
  };
  // The worker sends the email after the invoice is issued, to the main email of the customer, if it has one.
  const issuedToast = (number: string) => {
    const email = mainEmail(invoice.customer);
    done(email ? t("invoices.issuedSentToast", { number, email }) : t("invoices.issuedToast", { number }))();
  };
  const zone = data.tenant.timeZone;
  const money = (amount: string | bigint) => formatMoney(amount, invoice.total.currency);
  // The discount column shows only when a line has one, as on the PDF (#251).
  const lineDiscounts = invoice.lines.some((line) => BigInt(line.discount?.amount ?? 0) > BigInt(0));
  const day = (value: string) => formatDate(value, zone);
  const base = `/t/${encodeURIComponent(slug)}`;
  const isDraft = invoice.status === "DRAFT";
  const issued = !isDraft && invoice.status !== "VOID";
  const allows = (event: string) => invoice.allowedEvents.includes(event);
  const hasPayments = paidOn(invoice) > BigInt(0);
  const email = mainEmail(invoice.customer);
  // Money given back (PILOT-F5): a credit note while some of the total is not credited yet, a refund while some of a
  // received payment is left. The API refuses the rest; these only hide what would be refused.
  const creditNoteLeft = creditNoteMax(BigInt(invoice.total.amount), creditedOf(invoice.creditNotes));
  const canCreditNote = can.void && ISSUED_STATUSES.includes(invoice.status.toLowerCase()) && creditNoteLeft > BigInt(0);
  const leftOf = (payment: (typeof invoice.payments)[number]) => refundable(BigInt(payment.amount.amount), payment.refunds);
  const canRefund = (payment: (typeof invoice.payments)[number]) =>
    can.refund && REFUNDABLE_PAYMENT_STATUSES.includes(payment.status.toLowerCase()) && leftOf(payment) > BigInt(0);
  const refundPayment = invoice.payments.find((payment) => payment.id === refunding) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={invoice.number ? t("invoices.titleOf", { number: invoice.number }) : t("invoices.draftTitle")}
        status={<StatusBadge machine="invoice" state={invoice.status} />}
        actions={
          <div className="flex flex-wrap gap-2">
            {isDraft && can.manage && !editing && <Button onClick={() => setEditing(true)}>{t("invoices.edit")}</Button>}
            {isDraft && can.manage && allows("discarded") && (
              <ActionButton
                run={(key) => run(InvoiceDiscardDocument, { id: invoice.id, version: invoice.version }, "invoiceDiscard", key)}
                confirm={{ title: t("invoices.discardTitle"), consequence: t("invoices.discardConsequence"), confirmLabel: t("invoices.discard"), destructive: true }}
                onDone={done(t("invoices.discarded"))}
                onReload={reload}
              >
                {t("invoices.discard")}
              </ActionButton>
            )}
            {/* Not while lines are being edited: it would issue the lines saved before (#258). */}
            {isDraft && can.issue && allows("issued") && !editing && (
              <Button tone="primary" onClick={() => setDialog("issue")}>
                {email ? t("invoices.issueAndSend") : t("invoices.issue")}
              </Button>
            )}
            {["OPEN", "PARTIALLY_PAID"].includes(invoice.status) && can.collect && (
              <Button tone="primary" onClick={() => setDialog("pay")}>
                {t("payments.record")}
              </Button>
            )}
            {issued && can.issue && <Button onClick={() => setDialog("send")}>{t("invoices.sendAgain")}</Button>}
            {canCreditNote && <Button onClick={() => setDialog("creditNote")}>{t("moneyBack.creditNoteAction")}</Button>}
            {can.void && allows("written_off") && (
              <Button tone="danger" onClick={() => setDialog("writeOff")}>
                {t("moneyBack.writeOffAction")}
              </Button>
            )}
            {invoice.status === "OPEN" && can.void && allows("voided") && !hasPayments && (
              <Button tone="danger" onClick={() => setDialog("void")}>
                {t("invoices.void")}
              </Button>
            )}
          </div>
        }
      />

      <dl className={RECORD_SUMMARY}>
        <div>
          <dt className="text-sm text-text-muted">{t("invoices.customer")}</dt>
          <dd className="font-medium">
            {can.customer ? (
              <Link href={`${base}/customers/${encodeURIComponent(invoice.customer.id)}`} className="text-brand underline">
                {invoice.customer.displayName}
              </Link>
            ) : (
              invoice.customer.displayName
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t("invoices.total")}</dt>
          <dd className={RECORD_NUMBER}>{money(invoice.total.amount)}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t("invoices.paid")}</dt>
          <dd className={RECORD_NUMBER}>{money(invoice.paid.amount)}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t("invoices.balance")}</dt>
          <dd className={RECORD_NUMBER}>{money(invoice.balance.amount)}</dd>
        </div>
        {invoice.dueAt && (
          <div>
            <dt className="text-sm text-text-muted">{t("invoices.due")}</dt>
            <dd>{dueText(invoice, invoiceZone(invoice, data.locations.nodes, zone), now)}</dd>
          </div>
        )}
        {invoice.order && (
          <div>
            {/* "Order" over the number, not "Order SO-3" over "Open order SO-3"; without access, the number alone (MVP walk). */}
            <dt className="text-sm text-text-muted">{t("invoices.orderTerm")}</dt>
            <dd>
              {can.order ? (
                <Link href={`${base}/orders/${encodeURIComponent(invoice.order.id)}`} className="text-brand underline">
                  {invoice.order.number}
                </Link>
              ) : (
                invoice.order.number
              )}
            </dd>
          </div>
        )}
        {invoice.order?.name && (
          <div>
            <dt className="text-sm text-text-muted">{t("invoices.job")}</dt>
            <dd>{invoice.order.name}</dd>
          </div>
        )}
      </dl>

      {issued && (
        <section aria-label={t("invoices.pdf")} className="flex flex-col gap-1">
          {invoice.pdf?.downloadUrl ? (
            <a href={invoice.pdf.downloadUrl} className="self-start text-brand underline">
              {t("invoices.pdf")}
            </a>
          ) : (
            <p className="text-text-muted">{t("invoices.pdfMaking")}</p>
          )}
          {invoice.sendFailedAt ? (
            <Callout tone="warning">{t("invoices.sendFailed", { email: invoice.sentTo ?? email ?? "", date: day(invoice.sendFailedAt) })}</Callout>
          ) : invoice.sentAt ? (
            <p>{t("invoices.sentAt", { email: invoice.sentTo ?? "", date: day(invoice.sentAt) })}</p>
          ) : (
            !email && <p className="text-text-muted">{t("invoices.notSent")}</p>
          )}
        </section>
      )}

      {invoice.status === "VOID" && invoice.order && can.manage && (
        <Link href={newInvoiceHref(slug, { order: invoice.order.id })} className="self-start text-brand underline">
          {t("invoices.newDraft", { number: invoice.order.number })}
        </Link>
      )}

      {editing ? (
        <DraftEditor
          invoice={invoice}
          services={data.catalogItems.nodes.filter((item) => !item.archivedAt)}
          currency={data.tenant.currency}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            toast({ tone: "success", message: t("invoices.saved") });
            reload();
          }}
        />
      ) : (
        <section aria-labelledby="invoice-lines" className={RECORD_SECTION}>
          <h2 id="invoice-lines" className={RECORD_SECTION_TITLE}>
            {t("invoices.lines")}
          </h2>
          <table className="w-full text-left">
            <thead>
              <tr className={RECORD_TABLE_HEAD}>
                <th scope="col">{t("invoices.item")}</th>
                <th scope="col" className="text-right">
                  {t("invoices.quantity")}
                </th>
                <th scope="col" className="text-right">
                  {t("invoices.price")}
                </th>
                {lineDiscounts && (
                  <th scope="col" className="text-right">
                    {t("invoices.discount")}
                  </th>
                )}
                <th scope="col" className="text-right">
                  {t("invoices.lineTotal")}
                </th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line) => (
                <tr key={line.id} className="border-t border-border">
                  <td className="py-3 font-medium">{line.description}</td>
                  <td className="py-3 text-right tabular-nums">{line.quantity}</td>
                  <td className="py-3 text-right tabular-nums">{money(line.unitPrice.amount)}</td>
                  {lineDiscounts && <td className="py-2 text-right">{BigInt(line.discount?.amount ?? 0) > BigInt(0) ? `−${money(line.discount!.amount)}` : ""}</td>}
                  <td className="py-3 text-right font-semibold tabular-nums">{money(line.total.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <InvoiceTotals invoice={invoice} money={money} />
        </section>
      )}

      {files.length > 0 && (
        <section aria-labelledby="invoice-photos" className={RECORD_SECTION}>
          <h2 id="invoice-photos" className={RECORD_SECTION_TITLE}>
            {t("invoices.photos")}
          </h2>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {files.map(({ id, file }) => (
              <li key={id}>
                {file.downloadUrl && ["image/jpeg", "image/png"].includes(file.mimeType) ? (
                  <a href={file.downloadUrl} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- download links of the file store are not known to next/image */}
                    <img src={file.downloadUrl} alt={file.name} className="aspect-square w-full rounded-control object-cover" />
                  </a>
                ) : (
                  <a href={file.downloadUrl ?? undefined} className="text-sm break-all text-brand underline">
                    {file.name}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="invoice-payments" data-tour={TOUR_TARGET.invoiceMoney} className={RECORD_SECTION}>
        <h2 id="invoice-payments" className={RECORD_SECTION_TITLE}>
          {t("invoices.payments")}
        </h2>
        {invoice.payments.length === 0 ? (
          <p className="text-text-muted">{t("invoices.noPayments")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {invoice.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center gap-2">
                <span>{money(payment.allocations.find((part) => part.invoice.id === invoice.id)?.amount.amount ?? payment.amount.amount)}</span>
                <span className="text-text-muted">{t(`invoices.method.${payment.method}`)}</span>
                <StatusBadge machine="payment" state={payment.status} />
                {can.payments ? (
                  <Link href={`${base}/payments/${encodeURIComponent(payment.id)}`} className="text-brand underline">
                    {formatCalendarDate(payment.receivedOn)}
                  </Link>
                ) : (
                  <span className="text-text-muted">{formatCalendarDate(payment.receivedOn)}</span>
                )}
                {payment.note && <span className="text-text-muted">{payment.note}</span>}
                {can.refund && payment.allowedEvents.includes("payment_returned") && <TakeBack payment={payment} onDone={done(t("payments.takenBack"))} />}
                {canRefund(payment) && (
                  <Button onClick={() => setRefunding(payment.id)}>
                    {t("moneyBack.refundAction")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {invoice.creditNotes.length > 0 && (
        <section aria-labelledby="invoice-credit-notes">
          <h2 id="invoice-credit-notes" className="mb-2 text-lg font-semibold">
            {t("moneyBack.creditNotes")}
          </h2>
          <ul className="flex flex-col gap-2">
            {invoice.creditNotes.map((note) => (
              <li key={note.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium">{note.number}</span>
                <span className="text-text-muted">{day(note.createdAt)}</span>
                <span className="tabular-nums">−{money(note.amount.amount)}</span>
                <span className="min-w-0 break-words text-text-muted">{note.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tasks && (
        <section aria-labelledby="invoice-tasks">
          <h2 id="invoice-tasks" className={RECORD_SECTION_TITLE}>
            {t("tasks.title")}
          </h2>
          <RecordTasks slug={slug} subject={{ type: "INVOICE", id: invoice.id }} initial={tasks} zone={zone} now={now} />
        </section>
      )}

      {dialog === "issue" && <IssueDialog slug={slug} data={data} invoice={invoice} now={now} onClose={() => setDialog(null)} onIssued={(number) => issuedToast(number)} />}
      {dialog === "send" && <SendDialog invoice={invoice} onClose={() => setDialog(null)} onSent={(to) => done(t("invoices.sent", { email: to }))()} />}
      {dialog === "pay" && (
        <RecordPayment
          customer={{ id: invoice.customer.id, name: invoice.customer.displayName }}
          currency={invoice.total.currency}
          zone={zone}
          invoiceId={invoice.id}
          onClose={() => setDialog(null)}
          onRecorded={done(t("payments.recordedToast"))}
        />
      )}
      {dialog === "creditNote" && invoice.number && (
        <CreditNoteDialog
          invoice={{ ...invoice, number: invoice.number }}
          customer={{ name: invoice.customer.displayName }}
          save={(request, key) => run(CreditNoteIssueDocument, request, "creditNoteIssue", key)}
          onClose={() => setDialog(null)}
          onIssued={done(t("moneyBack.creditNoteIssued"))}
        />
      )}
      {dialog === "writeOff" && invoice.number && (
        <WriteOffDialog
          invoice={{ ...invoice, number: invoice.number }}
          save={(request, key) => run(InvoiceWriteOffDocument, request, "invoiceWriteOff", key)}
          onClose={() => setDialog(null)}
          onWrittenOff={done(t("moneyBack.writtenOff"))}
        />
      )}
      {refundPayment && invoice.number && (
        <RefundDialog
          payment={refundPayment}
          refundable={leftOf(refundPayment)}
          invoice={{ id: invoice.id, number: invoice.number, balance: invoice.balance }}
          customer={{ name: invoice.customer.displayName, credit: invoice.customer.credit }}
          save={(request, key) => run(PaymentRefundDocument, request, "paymentRefund", key)}
          onClose={() => setRefunding(null)}
          onRefunded={() => {
            setRefunding(null);
            done(t(PROVIDER_METHODS.includes(refundPayment.method) ? "moneyBack.refundedCard" : "moneyBack.refundedByHand"))();
          }}
        />
      )}
      {dialog === "void" && <VoidDialog invoice={invoice} onClose={() => setDialog(null)} onVoided={done(t("invoices.voided"))} />}
    </div>
  );
}
