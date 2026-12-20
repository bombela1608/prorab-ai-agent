import { calculatePrice } from "@/modules/catalog/pricing";
import { taxOn } from "@/modules/catalog/rules";
import type { CommandScope } from "@/platform/commands";
import { nextNumber } from "@/platform/commands/numbers";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { lockCurrency } from "@/platform/tenancy";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
// The workflows call these functions as guards and effects; the transitions are used only inside the functions.
import { created, INVOICE, mustTransition, SALES_ORDER } from "@/platform/transitions";
import { COUNTING_PAYMENT_STATUSES, INVOICE_DUE_DAYS, INVOICE_NUMBERS, ISSUED_STATUSES, PENDING_STATUSES, UNPAID_STATUSES } from "./rules";

// What invoices and payments do to each other and to their order, inside the transaction of the change (MVP-B8). The
// workflows in src/platform/transitions/definitions.ts call these as guards and effects.

const ZERO = BigInt(0);

/** A line to write on an invoice. `total` is computed here: quantity × unit price − discount. */
export interface InvoiceLineData {
  orderLineId: string | null;
  catalogItemId: string | null;
  description: string;
  quantity: string;
  unitPrice: bigint;
  discount: bigint;
  taxRate: string;
}

/** Lines of an order that are on no invoice, or only on void ones. */
export function unbilledLines(tx: Transaction, orderId: string) {
  return tx.orderLine.findMany({
    where: { orderId, removedAt: null, invoiceLines: { none: { invoice: { status: { not: "void" } } } } },
    orderBy: { position: "asc" },
  });
}

/** Replaces the lines of a draft and sets its totals. Its balance is its total, because a draft gets no money. */
export async function writeInvoiceLines(scope: CommandScope, invoiceId: string, lines: InvoiceLineData[]): Promise<void> {
  const { tx, tenantId, now } = scope;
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

/**
 * May the order be closed? An order with a total of zero always. Otherwise it needs a paid invoice, no invoice that is
 * still to issue or to pay, and no line that is not billed.
 */
export async function orderSettles(tx: Transaction, orderId: string): Promise<boolean> {
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { total: true } });
  if (order.total === ZERO) return true;
  const paid = await tx.invoice.count({ where: { orderId, status: "paid" } });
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

/** The money of each payment that is not on an invoice yet, by the id of the payment. One query for all of them. */
export async function unallocated(tx: Transaction, payments: { id: string; amount: bigint }[]): Promise<Map<string, bigint>> {
  const sums = payments.length
    ? await tx.paymentAllocation.groupBy({ by: ["paymentId"], where: { paymentId: { in: payments.map((payment) => payment.id) }, reversedAt: null }, _sum: { amount: true } })
    : [];
  const allocated = new Map(sums.map((row) => [row.paymentId, row._sum.amount ?? ZERO]));
  return new Map(payments.map((payment) => [payment.id, payment.amount - (allocated.get(payment.id) ?? ZERO)]));
}

/** Puts money of a payment on an invoice. The caller has checked the amount against the balance. */
export async function allocate(scope: CommandScope, paymentId: string, invoiceId: string, amount: bigint): Promise<void> {
  await scope.tx.paymentAllocation.create({ data: { id: newId(), tenantId: scope.tenantId, paymentId, invoiceId, amount, createdAt: scope.now, updatedAt: scope.now } });
}

/**
 * Balance = total − money on the invoice from payments that are not taken back. Saves it and, for an issued invoice,
 * sends `balance_changed`, whose guards choose `paid`, `partially_paid` or `open`.
 */
export async function refreshBalance(scope: CommandScope, invoiceId: string): Promise<void> {
  const { tx } = scope;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { total: true, status: true } });
  const sum = await tx.paymentAllocation.aggregate({
    where: { invoiceId, reversedAt: null, payment: { status: { in: COUNTING_PAYMENT_STATUSES } } },
    _sum: { amount: true },
  });
  const balance = invoice.total - (sum._sum.amount ?? ZERO);
  await tx.invoice.update({ where: { id: invoiceId }, data: { balance } });
  // More money than the total counts as paid (#137). Payments are checked against the balance, so this should not
  // happen; it is logged so it is not hidden (#337).
  if (balance < ZERO) log.warn("Invoice overpaid", { tenantId: scope.tenantId, invoiceId, overpaid: String(-balance) });
  if (ISSUED_STATUSES.includes(invoice.status)) await mustTransition(scope, { workflow: INVOICE, id: invoiceId }, "balance_changed");
}

const addDays = (date: string, days: number) =>
  new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + days)).toISOString().slice(0, 10);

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
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { orderId: true, total: true } });
  if (!invoice.orderId) return;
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

/** Taking a payment back: its money leaves every invoice, and their balances are calculated again. */
export async function reverseAllocations(scope: CommandScope, paymentId: string): Promise<void> {
  const allocations = await scope.tx.paymentAllocation.findMany({ where: { paymentId, reversedAt: null }, select: { id: true, invoiceId: true } });
  const invoiceIds = [...new Set(allocations.map((allocation) => allocation.invoiceId))];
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
  invoices: { status: string; balance: bigint }[],
  unbilled: bigint,
  paymentsForOrder: { status: string; unallocated: bigint }[],
): bigint {
  if (order.status === "cancelled") return ZERO;
  const issued = invoices.filter((invoice) => ISSUED_STATUSES.includes(invoice.status));
  const owed = issued.reduce((sum, invoice) => sum + invoice.balance, ZERO);
  const taken = paymentsForOrder.filter((payment) => COUNTING_PAYMENT_STATUSES.includes(payment.status)).reduce((sum, payment) => sum + payment.unallocated, ZERO);
  return owed + unbilled - taken;
}

/** Does the order have an issued invoice that still waits for money? Then a payment goes on it, not on the order. */
export async function hasUnpaidInvoice(tx: Transaction, orderId: string): Promise<boolean> {
  return (await tx.invoice.count({ where: { orderId, status: { in: UNPAID_STATUSES } } })) > 0;
}
