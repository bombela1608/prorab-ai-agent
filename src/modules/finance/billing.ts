import { calculatePrice } from "@/modules/catalog/pricing";
import { taxOn } from "@/modules/catalog/rules";
import type { CommandScope } from "@/platform/commands";
import { nextNumber } from "@/platform/commands/numbers";
import type { Transaction } from "@/platform/db";
import { eventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { t } from "@/ui/messages";
import { log } from "@/platform/log";
import { lockCurrency } from "@/platform/tenancy";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
// The workflows call these functions as guards and effects; the transitions are used only inside the functions.
import { created, INVOICE, mustTransition, PAYMENT, SALES_ORDER, startTimer } from "@/platform/transitions";
import { REQUEST_EXPIRED } from "@/modules/orders/rules";
import { COUNTING_PAYMENT_STATUSES, CREDIT_NOTE_NUMBERS, INVOICE_DUE_DAYS, INVOICE_NUMBERS, ISSUED_STATUSES, PAYABLE_STATUSES, PENDING_STATUSES, UNPAID_STATUSES } from "./rules";

// What invoices and payments do to each other and to their order, inside the transaction of the change (MVP-B8). The
// workflows in src/platform/transitions/definitions.ts call these as guards and effects.

const ZERO = BigInt(0);
/** Asks the worker to make the PDF of a new credit note. */
export const CREDIT_NOTE_ISSUED = "credit_note.issued";

/** A line to write on an invoice. `total` is computed here: quantity × unit price − discount. */
export interface InvoiceLineData {
  orderLineId: string | null;
  catalogItemId: string | null;
  description: string;
  quantity: string;
  unitPrice: bigint;
  discount: bigint;
  taxRate: string;
  /** Set on the line of a final invoice that subtracts a deposit (PILOT-B5). */
  depositInvoiceId?: string | null;
}

/** Lines of an order that are on no invoice, or only on void ones. */
export function unbilledLines(tx: Transaction, orderId: string) {
  return tx.orderLine.findMany({
    where: { orderId, removedAt: null, invoiceLines: { none: { invoice: { status: { not: "void" } } } } },
    orderBy: { position: "asc" },
  });
}

/**
 * Replaces the lines of a draft and sets its totals. Its balance is its total, because a draft gets no money. A final
 * invoice gets a line for each issued deposit of its order, made here from the deposits as they are now (PILOT-B5).
 */
export async function writeInvoiceLines(scope: CommandScope, invoiceId: string, given: InvoiceLineData[]): Promise<void> {
  const { tx, tenantId, now } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { kind: true, orderId: true } });
  const own = given.filter((line) => !line.depositInvoiceId);
  const lines = invoice.kind === "final" && invoice.orderId ? [...own, ...(await depositLines(tx, invoice.orderId, calculatePrice(own).total))] : own;
  const totals = calculatePrice(lines);
  await tx.invoiceLine.deleteMany({ where: { invoiceId } });
  await tx.invoiceLine.createMany({
    data: lines.map((line, index) => ({
      id: newId(),
      tenantId,
      invoiceId,
      position: index + 1,
      ...line,
      total: totals.lines[index].total,
      createdAt: now,
      updatedAt: now,
    })),
  });
  await tx.invoice.update({
    where: { id: invoiceId },
    data: { subtotal: totals.subtotal, taxTotal: totals.tax, total: totals.total, balance: totals.total, updatedAt: now },
  });
}

/** Creates a draft invoice with its lines and its history. Returns its id. */
export async function createInvoice(
  scope: CommandScope,
  invoice: { customerId: string; orderId: string | null; kind: string; dueAt?: Date | null },
  lines: InvoiceLineData[],
): Promise<string> {
  const { tx, tenantId, now } = scope;
  await lockCurrency(tx, tenantId);
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
  const id = newId();
  await tx.invoice.create({
    data: { id, tenantId, ...invoice, dueAt: invoice.dueAt ?? null, subtotal: ZERO, taxTotal: ZERO, total: ZERO, balance: ZERO, currency, createdAt: now, updatedAt: now },
  });
  await writeInvoiceLines(scope, id, lines);
  await created(scope, { workflow: INVOICE, id });
  return id;
}

/** An order line as a line of its invoice. */
export const lineOfOrder = (line: Awaited<ReturnType<typeof unbilledLines>>[number]): InvoiceLineData => ({
  orderLineId: line.id,
  catalogItemId: line.catalogItemId,
  description: line.description,
  quantity: line.quantity.toString(),
  unitPrice: line.unitPrice,
  discount: line.discount,
  taxRate: line.taxRate.toString(),
});

/** The status of a written-off invoice, whose unpaid rest the company gave up. */
const WRITTEN_OFF_STATUS = "uncollectible";

/**
 * The issued deposits of an order with what each takes off its final invoice (PILOT-B5). An open, partly paid or paid
 * deposit takes off its total less what was credited on it: the customer pays the rest of it on the deposit invoice, so
 * the two invoices together ask for the order total. A written-off deposit takes off only what was paid before it was
 * written off, and a void one nothing (second review of #659).
 */
export async function depositsOf(tx: Transaction, orderId: string) {
  const deposits = await tx.invoice.findMany({
    where: { orderId, kind: "deposit", status: { in: ISSUED_STATUSES } },
    select: { id: true, number: true, status: true, total: true },
    orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
  });
  const paid = deposits.length
    ? await tx.paymentAllocation.groupBy({
        by: ["invoiceId"],
        where: { invoiceId: { in: deposits.map((deposit) => deposit.id) }, reversedAt: null, payment: { status: { in: COUNTING_PAYMENT_STATUSES } } },
        _sum: { amount: true },
      })
    : [];
  const paidOn = new Map(paid.map((entry) => [entry.invoiceId, entry._sum.amount ?? ZERO]));
  const result: { id: string; number: string; left: bigint }[] = [];
  for (const deposit of deposits) {
    const left = deposit.status === WRITTEN_OFF_STATUS ? (paidOn.get(deposit.id) ?? ZERO) : deposit.total - (await creditedOf(tx, deposit.id));
    result.push({ id: deposit.id, number: deposit.number!, left });
  }
  return result;
}

/**
 * The lines of a final invoice that subtract the deposits of its order, each in its own line without tax. They take
 * off at most `upTo`, the total of the other lines, so the invoice never falls below zero.
 */
async function depositLines(tx: Transaction, orderId: string, upTo: bigint): Promise<InvoiceLineData[]> {
  let room = upTo;
  const lines: InvoiceLineData[] = [];
  for (const deposit of await depositsOf(tx, orderId)) {
    const amount = deposit.left < room ? deposit.left : room;
    if (amount <= ZERO) continue;
    room -= amount;
    lines.push({
      orderLineId: null,
      catalogItemId: null,
      description: t("invoices.depositLine", { number: deposit.number }),
      quantity: "1",
      unitPrice: -amount,
      discount: ZERO,
      taxRate: "0",
      depositInvoiceId: deposit.id,
    });
  }
  return lines;
}

/**
 * A final invoice before it is issued: its deposit lines made again, for deposits issued or credited since the draft.
 * The order is locked, after the invoice as everywhere, so no credit note on a deposit comes in between (depositBilled).
 */
export async function refreshDepositLines(scope: CommandScope, invoiceId: string): Promise<void> {
  const { orderId } = await scope.tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { orderId: true } });
  if (orderId) await scope.tx.$executeRaw`select 1 from sales_order where id = ${orderId}::uuid for update`;
  const lines = await scope.tx.invoiceLine.findMany({ where: { invoiceId, depositInvoiceId: null }, orderBy: { position: "asc" } });
  await writeInvoiceLines(
    scope,
    invoiceId,
    lines.map((line) => ({
      orderLineId: line.orderLineId,
      catalogItemId: line.catalogItemId,
      description: line.description,
      quantity: line.quantity.toString(),
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxRate: line.taxRate.toString(),
    })),
  );
}

/** Is a deposit invoice of the order issued and still waiting for money? Then the order is not confirmed and does not expire. */
export async function hasOpenDeposit(tx: Transaction, orderId: string): Promise<boolean> {
  return (await tx.invoice.count({ where: { orderId, kind: "deposit", status: { in: UNPAID_STATUSES } } })) > 0;
}

/**
 * Is this a deposit whose order has an issued final invoice? That invoice already subtracts the money paid on it, so a
 * credit note on the deposit would take it off twice (review of #659). The caller locked the invoice; the order is
 * locked after it, as refreshDepositLines does.
 */
export async function depositBilled(tx: Transaction, invoiceId: string): Promise<boolean> {
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { kind: true, orderId: true } });
  if (invoice.kind !== "deposit" || !invoice.orderId) return false;
  await tx.$executeRaw`select 1 from sales_order where id = ${invoice.orderId}::uuid for update`;
  return (await tx.invoice.count({ where: { orderId: invoice.orderId, kind: "final", status: { in: ISSUED_STATUSES } } })) > 0;
}

/** The refusal of a credit note on a deposit that a final invoice already subtracts. */
export const DEPOSIT_BILLED = { code: "GUARD_FAILED", reason: "deposit_billed", message: "The final invoice of the order already subtracts this deposit." } as const;

/**
 * A void deposit no longer holds its order (PILOT-B5). A request whose time to expire passed while the deposit was open
 * stayed `requested`, because the timer found the deposit; it gets a timer again, which fires at once.
 */
export async function releaseOrderOfDeposit(scope: CommandScope, invoiceId: string): Promise<void> {
  const { tx, now } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { kind: true, orderId: true } });
  if (invoice.kind !== "deposit" || !invoice.orderId) return;
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: invoice.orderId }, select: { status: true } });
  if (order.status !== "requested" || (await hasOpenDeposit(tx, invoice.orderId))) return;
  const timers = await tx.timer.findMany({ where: { entityType: SALES_ORDER.machine, entityId: invoice.orderId, event: REQUEST_EXPIRED }, select: { doneAt: true } });
  if (timers.length > 0 && timers.every((timer) => timer.doneAt !== null)) await startTimer(scope, { workflow: SALES_ORDER, id: invoice.orderId }, REQUEST_EXPIRED, now);
}

/**
 * What the deposits of an order take off its balance while it has no issued final invoice: the deposit invoices are
 * counted with their balance, and the money of the order is its total, deposits included. Zero once the final invoice
 * is issued, because that invoice subtracts them itself.
 */
export function depositsTakenOff(invoices: { kind: string; status: string; total: bigint; credited: bigint }[]): bigint {
  const issued = invoices.filter((invoice) => ISSUED_STATUSES.includes(invoice.status));
  if (issued.some((invoice) => invoice.kind === "final")) return ZERO;
  return issued.filter((invoice) => invoice.kind === "deposit").reduce((sum, invoice) => sum + invoice.total - invoice.credited, ZERO);
}

/** Statuses of an invoice that let its order close. */
const SETTLED_INVOICE_STATUSES = ["paid", "uncollectible"];

/**
 * May the order be closed? An order with a total of zero always. Otherwise it needs a paid invoice, no invoice that is
 * still to issue or to pay, and no line that is not billed.
 */
export async function orderSettles(tx: Transaction, orderId: string): Promise<boolean> {
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { total: true } });
  if (order.total === ZERO) return true;
  // A written-off invoice ends like a paid one: nothing more is waited for (PILOT-B5).
  const paid = await tx.invoice.count({ where: { orderId, status: { in: SETTLED_INVOICE_STATUSES } } });
  const pending = await tx.invoice.count({ where: { orderId, status: { in: PENDING_STATUSES } } });
  const open = await unbilledLines(tx, orderId);
  return paid > 0 && pending === 0 && open.length === 0;
}

/** Closes a completed order once nothing is left to bill or to pay. A closed order stays closed. */
export async function settleOrder(scope: CommandScope, orderId: string): Promise<void> {
  const order = await scope.tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true } });
  if (order?.status === "completed" && (await orderSettles(scope.tx, orderId))) await mustTransition(scope, { workflow: SALES_ORDER, id: orderId }, "settled");
}

/**
 * A completed order gets a draft final invoice with the lines that are not billed yet. An order with a total of zero
 * gets none and is closed at once.
 */
export async function billCompletedOrder(scope: CommandScope, orderId: string): Promise<void> {
  const order = await scope.tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true, total: true } });
  const lines = order.total === ZERO ? [] : await unbilledLines(scope.tx, orderId);
  if (lines.length > 0) await createInvoice(scope, { customerId: order.customerId, orderId, kind: "final" }, lines.map(lineOfOrder));
  else await settleOrder(scope, orderId);
}

/** The location of an invoice: the one of its order, otherwise the oldest one of the company. */
export async function locationOfInvoice(tx: Transaction, orderId: string | null) {
  if (orderId) {
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { location: true } });
    return order.location;
  }
  return tx.location.findFirstOrThrow({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

/**
 * The money of each payment that is on no invoice, by the id of the payment: its credit. Every refund that did not fail
 * is taken off, also while it waits for the provider, so the same money is never given back or used twice. A refund
 * from an invoice took its money off the invoice when it was made (holdRefundMoney), so that money is in no allocation
 * either (PILOT-B5).
 * Two queries for all of them.
 */
export async function unallocated(tx: Transaction, payments: { id: string; amount: bigint }[]): Promise<Map<string, bigint>> {
  const ids = payments.map((payment) => payment.id);
  const sums = ids.length ? await tx.paymentAllocation.groupBy({ by: ["paymentId"], where: { paymentId: { in: ids }, reversedAt: null }, _sum: { amount: true } }) : [];
  const refunds = ids.length ? await tx.refund.groupBy({ by: ["paymentId"], where: { paymentId: { in: ids }, failedAt: null }, _sum: { amount: true } }) : [];
  const allocated = new Map(sums.map((row) => [row.paymentId, row._sum.amount ?? ZERO]));
  const returned = new Map(refunds.map((row) => [row.paymentId, row._sum.amount ?? ZERO]));
  return new Map(payments.map((payment) => [payment.id, payment.amount - (allocated.get(payment.id) ?? ZERO) - (returned.get(payment.id) ?? ZERO)]));
}

/** Puts money of a payment on an invoice. The caller has checked the amount against the balance. */
export async function allocate(scope: CommandScope, paymentId: string, invoiceId: string, amount: bigint): Promise<void> {
  await scope.tx.paymentAllocation.create({ data: { id: newId(), tenantId: scope.tenantId, paymentId, invoiceId, amount, createdAt: scope.now, updatedAt: scope.now } });
}

/** Money of payments on an invoice that is not taken back: what was paid on it, net of refunds (PILOT-B5). */
export async function moneyOnInvoice(tx: Transaction, invoiceId: string): Promise<bigint> {
  const sum = await tx.paymentAllocation.aggregate({
    where: { invoiceId, reversedAt: null, payment: { status: { in: COUNTING_PAYMENT_STATUSES } } },
    _sum: { amount: true },
  });
  return sum._sum.amount ?? ZERO;
}

/** The sum of the credit notes of an invoice. */
export async function creditNotesOf(tx: Transaction, invoiceId: string): Promise<bigint> {
  return (await tx.creditNote.aggregate({ where: { invoiceId }, _sum: { amount: true } }))._sum.amount ?? ZERO;
}

/**
 * What is credited on an invoice: its credit notes, and the refunds from it that wait for the provider and will make a
 * credit note when they settle. Their money already left the invoice (see refundPayment), so counting them keeps the
 * balance where it will be, and no second credit note can take the same amount (PILOT-B5).
 */
export async function creditedOf(tx: Transaction, invoiceId: string): Promise<bigint> {
  const pending = await tx.refund.aggregate({ where: { invoiceId, creditNoteWanted: true, settledAt: null, failedAt: null }, _sum: { amount: true } });
  return (await creditNotesOf(tx, invoiceId)) + (pending._sum.amount ?? ZERO);
}

/**
 * The refunds from an invoice without a credit note that wait for the provider. Their money already left the invoice
 * (holdRefundMoney), but the customer owes it again only when the provider confirms the refund: until then it counts
 * as if it were still on the invoice, so the invoice does not open, and no reminder asks for money that is still on
 * its way back (review of #646).
 */
export async function waitingRefundsOf(tx: Transaction, invoiceId: string): Promise<bigint> {
  // A refund of a payment that the bank took back is extra money to the customer, not money on its way back (review of #708).
  const waiting = await tx.refund.aggregate({
    where: { invoiceId, creditNoteWanted: false, settledAt: null, failedAt: null, payment: { status: { in: COUNTING_PAYMENT_STATUSES } } },
    _sum: { amount: true },
  });
  return waiting._sum.amount ?? ZERO;
}

/**
 * Balance = total − credit notes − money on the invoice from payments that are not taken back, less the refunds from it
 * that wait for the provider (waitingRefundsOf), down to zero. A settled refund lowers the money on the invoice that it came from, so the customer owes it
 * again unless a credit note of the same amount was made (PILOT-B5). Saves it and, for an issued invoice, sends
 * `balance_changed`, whose guards choose the new status.
 */
export async function refreshBalance(scope: CommandScope, invoiceId: string): Promise<void> {
  const { tx } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { total: true, status: true } });
  const owed = invoice.total - (await creditedOf(tx, invoiceId)) - (await moneyOnInvoice(tx, invoiceId));
  // A waiting refund keeps the balance where it was before the refund, never below zero: after a credit note in between
  // the customer may owe nothing even when it settles.
  const waiting = owed > ZERO ? await waitingRefundsOf(tx, invoiceId) : ZERO;
  const balance = owed > ZERO ? (owed > waiting ? owed - waiting : ZERO) : owed;
  await tx.invoice.update({ where: { id: invoiceId }, data: { balance } });
  // More money than the total counts as paid (#137). Payments are checked against the balance, so this should not
  // happen; it is logged so it is not hidden (#337).
  if (balance < ZERO) log.warn("Invoice overpaid", { tenantId: scope.tenantId, invoiceId, overpaid: String(-balance) });
  if (ISSUED_STATUSES.includes(invoice.status)) await mustTransition(scope, { workflow: INVOICE, id: invoiceId }, "balance_changed");
}

/**
 * Before an invoice is issued: the next number, the issue time, and the due time, 14 days later at the end of the day
 * in the time zone of the location. A due time set on the draft stays while it lies ahead. If issuing is refused, the transaction rolls
 * back and the number is free again.
 */
export async function numberInvoice(scope: CommandScope, invoiceId: string): Promise<void> {
  const { tx, now } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { orderId: true, dueAt: true } });
  const location = await locationOfInvoice(tx, invoice.orderId);
  const lastDay = addDays(dateInZone(now, location.timeZone), INVOICE_DUE_DAYS);
  // A due date of the draft that has passed by now gives way to the default, so no invoice is overdue at once (#118).
  const dueAt = invoice.dueAt && invoice.dueAt > now ? invoice.dueAt : new Date(zonedToUtcOrThrow(addDays(lastDay, 1), "00:00", location.timeZone).getTime() - 1);
  await tx.invoice.update({ where: { id: invoiceId }, data: { number: await nextNumber(scope, INVOICE_NUMBERS), issuedAt: now, dueAt } });
}

/** When an invoice of an order is issued, the money taken for the order goes on it, the oldest payment first. */
export async function applyOrderMoney(scope: CommandScope, invoiceId: string): Promise<void> {
  const { tx } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { orderId: true, total: true, kind: true } });
  // The money of the order waits for its final invoice; a deposit is paid on its own (PILOT-B5).
  if (!invoice.orderId || invoice.kind === "deposit") return;
  let left = invoice.total;
  const payments = await tx.payment.findMany({
    where: { orderId: invoice.orderId, status: { in: COUNTING_PAYMENT_STATUSES } },
    orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const unallocatedOf = await unallocated(tx, payments);
  for (const payment of payments) {
    if (left <= ZERO) break;
    const free = unallocatedOf.get(payment.id)!;
    const amount = free < left ? free : left;
    if (amount <= ZERO) continue;
    await allocate(scope, payment.id, invoiceId, amount);
    left -= amount;
  }
  if (left !== invoice.total) await refreshBalance(scope, invoiceId);
}

/**
 * Taking a payment back: its money leaves every invoice, and their balances are calculated again. So do the balances of
 * the invoices that its waiting refunds came from: a refund of a payment taken back is no money on its way back
 * (waitingRefundsOf), also on an invoice that has no money of the payment left (#387).
 */
export async function reverseAllocations(scope: CommandScope, paymentId: string): Promise<void> {
  const allocations = await scope.tx.paymentAllocation.findMany({ where: { paymentId, reversedAt: null }, select: { id: true, invoiceId: true } });
  const waiting = await scope.tx.refund.findMany({ where: { paymentId, invoiceId: { not: null }, settledAt: null, failedAt: null }, select: { invoiceId: true } });
  const invoiceIds = [...new Set([...allocations.map((allocation) => allocation.invoiceId), ...waiting.map((refund) => refund.invoiceId!)])].sort();
  // The invoices are locked in the order of their ids, as recordOfflinePayment does: two payments taken back at once
  // that share invoices would otherwise each hold one and wait for the other, and one would fail as a deadlock (#118).
  if (invoiceIds.length > 0) await scope.tx.$executeRaw`select 1 from invoice where id = any(${invoiceIds}::uuid[]) order by id for update`;
  await scope.tx.paymentAllocation.updateMany({ where: { paymentId, reversedAt: null }, data: { reversedAt: scope.now, updatedAt: scope.now } });
  for (const invoiceId of invoiceIds) await refreshBalance(scope, invoiceId);
}

/** An order line with the statuses of the invoices that bill it, to tell what is still to bill. */
export interface OrderLineBilling {
  total: bigint;
  taxRate: { toString(): string };
  invoiceLines: { invoice: { status: string } }[];
}

/** What the order lines that no issued invoice bills cost, tax included, priced as the order prices them. */
export function unbilledAmount(lines: OrderLineBilling[]): bigint {
  return lines
    .filter((line) => !line.invoiceLines.some((entry) => ISSUED_STATUSES.includes(entry.invoice.status)))
    .reduce((sum, line) => sum + line.total + taxOn(line.total, line.taxRate.toString()), ZERO);
}

/** The lines of orders that count for their balance, with the invoices that bill them. */
export const ORDER_LINE_BILLING = { total: true, taxRate: true, orderId: true, invoiceLines: { select: { invoice: { select: { status: true } } } } } as const;

/**
 * Balance of an order: the balances of its issued invoices, plus what its lines that no issued invoice bills cost,
 * minus the money taken for the order that is on no invoice yet. Zero when cancelled (#118: an order of 500 with a paid
 * invoice of 300 still has 200 to pay). The unbilled part comes from the order lines, tax included, so extra lines or
 * changed prices on an invoice do not move it.
 */
export function orderBalance(
  order: { status: string },
  invoices: { kind: string; status: string; total: bigint; balance: bigint; credited: bigint }[],
  unbilled: bigint,
  paymentsForOrder: { status: string; unallocated: bigint }[],
): bigint {
  if (order.status === "cancelled") return ZERO;
  const issued = invoices.filter((invoice) => ISSUED_STATUSES.includes(invoice.status));
  const owed = issued.reduce((sum, invoice) => sum + invoice.balance, ZERO);
  const taken = paymentsForOrder.filter((payment) => COUNTING_PAYMENT_STATUSES.includes(payment.status)).reduce((sum, payment) => sum + payment.unallocated, ZERO);
  return owed + unbilled - taken - depositsTakenOff(invoices);
}

/**
 * Does the order have an issued invoice that still waits for money? Then a payment goes on it, not on the order. An
 * open deposit does not count: cash at the visit is still taken for the order (PILOT-B5).
 */
export async function hasUnpaidInvoice(tx: Transaction, orderId: string): Promise<boolean> {
  return (await tx.invoice.count({ where: { orderId, kind: { not: "deposit" }, status: { in: UNPAID_STATUSES } } })) > 0;
}

/**
 * Takes `amount` of money off an invoice, the newest allocations first, of one payment when it is given. An allocation
 * that keeps a part is ended and made again with that part, so the history shows both. The caller locked the invoice and
 * refreshes its balance. The money taken off is credit of the customer again, unless a refund gives it back.
 */
export async function lowerAllocations(scope: CommandScope, invoiceId: string, amount: bigint, paymentId?: string): Promise<void> {
  const { tx, tenantId, now } = scope;
  const allocations = await tx.paymentAllocation.findMany({
    where: { invoiceId, reversedAt: null, ...(paymentId ? { paymentId } : { payment: { status: { in: COUNTING_PAYMENT_STATUSES } } }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  let left = amount;
  for (const allocation of allocations) {
    if (left <= ZERO) break;
    const taken = allocation.amount < left ? allocation.amount : left;
    await tx.paymentAllocation.update({ where: { id: allocation.id }, data: { reversedAt: now, updatedAt: now, version: { increment: 1 } } });
    if (taken < allocation.amount)
      await tx.paymentAllocation.create({ data: { id: newId(), tenantId, paymentId: allocation.paymentId, invoiceId, amount: allocation.amount - taken, createdAt: now, updatedAt: now } });
    left -= taken;
  }
  // The callers check the amount against the money on the invoice first, so this is a defect.
  if (left > ZERO) throw new Error(`The invoice ${invoiceId} has ${left} less money on it than is taken off.`);
}

/**
 * Makes a credit note of an issued invoice, with the next number and the tax in the share of the invoice, rounded to the
 * nearest minor unit. Money on the invoice above what is still owed becomes credit of the customer. Refreshes the
 * balance. The caller locked the invoice and checked the amount. Returns its id.
 */
export async function issueCreditNote(scope: CommandScope, invoiceId: string, amount: bigint, reason: string): Promise<string> {
  const { tx, tenantId, now } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { total: true, taxTotal: true, currency: true } });
  // The tax of the credit notes so far, rounded once: the notes of the whole total add up to the tax of the invoice, without
  // a cent lost to rounding each note.
  const taxShare = (credited: bigint) => (invoice.total > ZERO ? (credited * invoice.taxTotal * BigInt(2) + invoice.total) / (invoice.total * BigInt(2)) : ZERO);
  const before = await creditNotesOf(tx, invoiceId);
  const tax = taxShare(before + amount) - taxShare(before);
  const id = newId();
  await tx.creditNote.create({
    data: {
      id,
      tenantId,
      number: await nextNumber(scope, CREDIT_NOTE_NUMBERS),
      invoiceId,
      amount,
      taxTotal: tax,
      currency: invoice.currency,
      reason,
      issuedBy: scope.actor.type === "member" ? scope.actor.id : null,
      createdAt: now,
      updatedAt: now,
    },
  });
  const over = (await moneyOnInvoice(tx, invoiceId)) - (invoice.total - (await creditedOf(tx, invoiceId)));
  if (over > ZERO) await lowerAllocations(scope, invoiceId, over);
  await refreshBalance(scope, invoiceId);
  await eventBus().publish(tx, { id: newId(), type: CREDIT_NOTE_ISSUED, tenantId, occurredAt: now, entity: { type: "credit_note", id }, data: {} });
  return id;
}

/**
 * Takes the money of a new refund from an invoice off that invoice at once, before the provider answers, so no credit
 * note or allocation can use it meanwhile (review of #646). The balance stays while the refund waits: with a credit note
 * wanted it counts as credited (creditedOf), without one as waiting (waitingRefundsOf), and the customer owes it again
 * when it settles. The caller locked the payment and then the invoice.
 */
export async function holdRefundMoney(scope: CommandScope, refundId: string): Promise<void> {
  const refund = await scope.tx.refund.findUniqueOrThrow({ where: { id: refundId } });
  if (!refund.invoiceId) return;
  await lowerAllocations(scope, refund.invoiceId, refund.amount, refund.paymentId);
  await refreshBalance(scope, refund.invoiceId);
}

/**
 * A refund failed at the provider: the money stayed with the company. Its part from an invoice goes back on the invoice,
 * up to what the invoice still owes; the rest is credit of the customer. Money of a payment that the bank took back in
 * a lost dispute counts nowhere, so none goes back. The caller locked the payment and marked the refund failed.
 */
export async function releaseRefundMoney(scope: CommandScope, refundId: string): Promise<void> {
  const { tx } = scope;
  const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: { select: { status: true } } } });
  if (!refund.invoiceId) return;
  await tx.$executeRaw`select 1 from invoice where id = ${refund.invoiceId}::uuid for update`;
  // Without the waiting refund, what the invoice owes now.
  await refreshBalance(scope, refund.invoiceId);
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: refund.invoiceId }, select: { balance: true, status: true } });
  const back = refund.amount < invoice.balance ? refund.amount : invoice.balance;
  if (back <= ZERO || !PAYABLE_STATUSES.includes(invoice.status) || !COUNTING_PAYMENT_STATUSES.includes(refund.payment.status)) return;
  await allocate(scope, refund.paymentId, refund.invoiceId, back);
  await refreshBalance(scope, refund.invoiceId);
}

/**
 * A refund is settled: the money is back with the customer. A refund of credit changes no invoice. A refund from an
 * invoice took its money off it when it was made (holdRefundMoney); with a credit note wanted, the credit note is made
 * now, so the balance stays. Then the payment is `partially_refunded` or `refunded`. The caller locked the payment and
 * the refund, which is neither settled nor failed.
 */
export async function settleRefund(scope: CommandScope, refundId: string): Promise<void> {
  const { tx, now } = scope;
  const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
  await tx.refund.update({ where: { id: refundId }, data: { settledAt: now, updatedAt: now, version: { increment: 1 } } });
  if (refund.invoiceId) {
    await tx.$executeRaw`select 1 from invoice where id = ${refund.invoiceId}::uuid for update`;
    if (refund.creditNoteWanted) {
      const creditNoteId = await issueCreditNote(scope, refund.invoiceId, refund.amount, refund.reason);
      await tx.refund.update({ where: { id: refundId }, data: { creditNoteId } });
    } else await refreshBalance(scope, refund.invoiceId);
  }
  await mustTransition(scope, { workflow: PAYMENT, id: refund.paymentId }, "refund_settled");
}
