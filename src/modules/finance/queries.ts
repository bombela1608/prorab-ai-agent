import type { Prisma } from "@/generated/prisma/client";
import { moneyOf } from "@/modules/catalog";
import { lineTotals } from "@/modules/catalog/pricing";
import { itemOf } from "@/modules/catalog/queries";
import { customersByIds } from "@/modules/crm";
import { fileOf } from "@/modules/files/queries";
import { employeesByIds } from "@/modules/team";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { checkFilterIds, isUuid } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { INVOICE, PAYMENT } from "@/platform/transitions";
import { ORDER_LINE_BILLING, orderBalance, unallocated, unbilledAmount } from "./billing";
import { COUNTING_PAYMENT_STATUSES, paidOf, UNPAID_STATUSES } from "./rules";
import { pageCursor, pageSize } from "@/platform/paging";
import { AppError } from "@/platform/errors";
import { addDays, isCalendarDate, zonedToUtcOrThrow } from "@/platform/time/zones";

// Reads of invoices and payments for docs/api/graphql/staff/01-mvp.graphql (MVP-B8). An invoice belongs to the location
// of its order, otherwise to the oldest location; "own" invoices are those of own orders. A payment belongs to its
// order, otherwise to the order of an invoice it pays, otherwise to the oldest location; "own" payments are those the
// person collected or of own orders.

const NONE = { id: { in: [] as string[] } };
const ZERO = BigInt(0);

/** Events of an invoice and of a payment that people send through an operation, with the permission of each. */
const INVOICE_EVENT_PERMISSIONS: Record<string, string> = { issued: "invoice.issue", discarded: "invoice.manage", voided: "invoice.void", written_off: "invoice.void" };
const PAYMENT_EVENT_PERMISSIONS: Record<string, string> = { payment_returned: "payment.refund" };

type OrdersInRange = (filter: ScopeFilter) => Prisma.SalesOrderWhereInput;
type OrdersByIds = (tx: Transaction, context: RequestContext, ids: readonly string[]) => Promise<Map<string, unknown>>;
let orders: { inRange: OrdersInRange; byIds: OrdersByIds } | null = null;

/** Called once by src/modules/orders: invoices and payments show their order, and own ones are those of own orders. */
export function linkInvoiceOrders(inRange: OrdersInRange, byIds: OrdersByIds): void {
  orders = { inRange, byIds };
}

function linkedOrders() {
  if (!orders) throw new Error("src/modules/orders is not loaded, so invoices cannot show their orders.");
  return orders;
}

/** Orders in the range of a filter, as src/modules/orders defines it. */
export const ordersInRange: OrdersInRange = (filter) => linkedOrders().inRange(filter);

/** The oldest location of the company: invoices and payments without an order belong to it. */
async function oldestLocationId(tx: Transaction): Promise<string | null> {
  return (await tx.location.findFirst({ orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } }))?.id ?? null;
}

/** Invoices in the range of a filter. */
export function invoicesInRange(filter: ScopeFilter, oldest: string | null): Prisma.InvoiceWhereInput {
  const locations = filter.locationIds;
  return {
    AND: [
      filter.scope === "OWN" ? { order: linkedOrders().inRange(filter) } : {},
      locations !== null ? { OR: [{ order: { locationId: { in: [...locations] } } }, oldest && locations.includes(oldest) ? { orderId: null } : NONE] } : {},
    ],
  };
}

/** Payments in the range of a filter. */
export function paymentsInRange(filter: ScopeFilter, oldest: string | null): Prisma.PaymentWhereInput {
  const locations = filter.locationIds;
  const own = linkedOrders().inRange(filter);
  return {
    AND: [
      filter.scope === "OWN"
        ? { OR: [{ collectedByEmployeeId: filter.employeeId ?? "00000000-0000-0000-0000-000000000000" }, { order: own }, { allocations: { some: { invoice: { order: own } } } }] }
        : {},
      locations !== null
        ? {
            OR: [
              { order: { locationId: { in: [...locations] } } },
              { orderId: null, allocations: { some: { invoice: { order: { locationId: { in: [...locations] } } } } } },
              oldest && locations.includes(oldest) ? { orderId: null, allocations: { none: { invoice: { orderId: { not: null } } } } } : NONE,
            ],
          }
        : {},
    ],
  };
}

const LINE_INCLUDE = {
  catalogItem: { include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } } },
} satisfies Prisma.InvoiceLineInclude;
const CREDIT_NOTE_ORDER = [{ createdAt: "asc" }, { id: "asc" }] satisfies Prisma.CreditNoteOrderByWithRelationInput[];
const INVOICE_INCLUDE = {
  lines: { orderBy: { position: "asc" }, include: LINE_INCLUDE },
  pdfFile: true,
  creditNotes: { orderBy: CREDIT_NOTE_ORDER, include: { pdfFile: true } },
} satisfies Prisma.InvoiceInclude;

/** Shows the order of a record. Orders of these records are given; others are read only when a query asks for them. */
function setOrder(target: Record<string, unknown>, context: RequestContext, orderId: string | null, known: ReadonlyMap<string, unknown>) {
  if (!orderId) return void (target.order = null);
  if (known.has(orderId)) return void (target.order = known.get(orderId));
  let read: Promise<unknown> | null = null;
  Object.defineProperty(target, "order", {
    enumerable: true,
    configurable: true,
    get: () => (read ??= withTenant(context.tenantId, async (tx) => (await linkedOrders().byIds(tx, context, [orderId])).get(orderId) ?? null)),
  });
}

type Graph = { invoices: Map<string, Record<string, unknown>>; payments: Map<string, Record<string, unknown>> };

/**
 * Invoices and payments by id in the shape of the schema. Invoices and payments that they name through money, and are
 * not among them, are read together only when a query asks for one of them, so a long history of a customer costs
 * nothing until it is shown.
 * Cost: one read each of allocations, invoices, payments, customers and employees; one more transaction for the
 * neighbours when they are asked for, with up to three reads more for their range.
 */
export async function financeGraph(
  tx: Transaction,
  context: RequestContext,
  wanted: { invoiceIds?: readonly string[]; paymentIds?: readonly string[]; orders?: ReadonlyMap<string, unknown>; customers?: ReadonlyMap<string, unknown> },
): Promise<Graph> {
  const invoiceIds = [...new Set(wanted.invoiceIds ?? [])];
  const paymentIds = [...new Set(wanted.paymentIds ?? [])];
  // One transaction runs one query at a time, so the reads follow each other.
  const allocations =
    invoiceIds.length + paymentIds.length === 0
      ? []
      : await tx.paymentAllocation.findMany({
          where: { OR: [{ invoiceId: { in: invoiceIds } }, { paymentId: { in: paymentIds } }] },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
  const invoiceRows = invoiceIds.length ? await tx.invoice.findMany({ where: { id: { in: invoiceIds } }, include: INVOICE_INCLUDE }) : [];
  const paymentRows = paymentIds.length
    ? await tx.payment.findMany({ where: { id: { in: paymentIds } }, include: { refunds: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { creditNote: { include: { pdfFile: true } } } }, receipt: { include: { file: true } } } })
    : [];
  // The customers that the caller has already, such as that of the order of the page, are not read again (#359).
  const knownCustomers = wanted.customers ?? new Map<string, unknown>();
  const customers = new Map<string, unknown>([
    ...knownCustomers,
    ...(await customersByIds(
      tx,
      context,
      [...invoiceRows, ...paymentRows].map((row) => row.customerId).filter((id) => !knownCustomers.has(id)),
    )),
  ]);
  const collectors = await employeesByIds(
    tx,
    context,
    paymentRows.flatMap((row) => (row.collectedByEmployeeId ? [row.collectedByEmployeeId] : [])),
  );
  const known = wanted.orders ?? new Map<string, unknown>();
  // The invoices and payments named through money that are not shown here, read once when a query asks for them. Only
  // those in the person's range are read; the others are left out of the lists that name them.
  let others: Promise<Graph> | null = null;
  const neighbours = () =>
    (others ??= withTenant(context.tenantId, async (next) =>
      financeGraph(
        next,
        context,
        await reachable(next, context, {
          invoiceIds: [...allocations.map((allocation) => allocation.invoiceId), ...paymentRows.flatMap((row) => row.refunds.flatMap((refund) => (refund.invoiceId ? [refund.invoiceId] : [])))].filter(
            (id) => !invoiceIds.includes(id),
          ),
          paymentIds: allocations.map((allocation) => allocation.paymentId).filter((id) => !paymentIds.includes(id)),
          orders: known,
        }),
      ),
    ));

  const invoices = new Map<string, Record<string, unknown>>();
  for (const row of invoiceRows) {
    const money = (amount: bigint) => moneyOf(amount, row.currency);
    const events = [...new Set(INVOICE.rows.filter((entry) => entry.from === row.status).map((entry) => entry.event))];
    const totals = lineTotals(row.lines.map((line) => ({ total: line.total, discount: line.discount, taxRate: line.taxRate.toString() })));
    const credited = row.creditNotes.reduce((sum, note) => sum + note.amount, ZERO);
    const invoice: Record<string, unknown> = {
      ...row,
      kind: row.kind.toUpperCase(),
      status: row.status.toUpperCase(),
      allowedEvents: events.filter((event) => INVOICE_EVENT_PERMISSIONS[event] && context.can(INVOICE_EVENT_PERMISSIONS[event])),
      isOverdue: UNPAID_STATUSES.includes(row.status) && row.dueAt !== null && row.dueAt < context.now,
      customer: customers.get(row.customerId),
      lines: row.lines.map((line) => ({
        ...line,
        catalogItem: line.catalogItem && itemOf(line.catalogItem, row.currency),
        quantity: line.quantity.toString(),
        unitPrice: money(line.unitPrice),
        discount: line.discount > ZERO ? money(line.discount) : null,
        taxRate: line.taxRate.toString(),
        total: money(line.total),
      })),
      // The subtotal and tax as stored; the discounts and the tax of each rate from the lines, which add up to them.
      subtotal: money(row.subtotal),
      discount: money(totals.discount),
      tax: money(row.taxTotal),
      taxes: totals.taxes.map((entry) => ({ rate: entry.rate, amount: money(entry.tax) })),
      total: money(row.total),
      paid: money(paidOf(row.status, row.total, row.balance, credited)),
      balance: money(row.balance),
      // Null until the worker has made it.
      pdf: row.pdfFile ? fileOf(row.pdfFile, context) : null,
      // Online payment comes with the pilot.
      paymentUrl: null,
    };
    invoice.creditNotes = row.creditNotes.map((note) => creditNoteOf(note, invoice, context));
    setOrder(invoice, context, row.orderId, known);
    invoices.set(row.id, invoice);
  }

  const payments = new Map<string, Record<string, unknown>>();
  for (const row of paymentRows) {
    const money = (amount: bigint) => moneyOf(amount, row.currency);
    const own = allocations.filter((allocation) => allocation.paymentId === row.id);
    const active = own.filter((allocation) => allocation.reversedAt === null);
    const used = active.reduce((sum, allocation) => sum + allocation.amount, ZERO);
    // Every refund that did not fail: one from an invoice took its money off when it was made (holdRefundMoney).
    const creditRefunded = row.refunds.filter((refund) => !refund.failedAt).reduce((sum, refund) => sum + refund.amount, ZERO);
    const events = [...new Set(PAYMENT.rows.filter((entry) => entry.from === row.status).map((entry) => entry.event))];
    const payment: Record<string, unknown> = {
      ...row,
      method: row.method.toUpperCase(),
      status: row.status.toUpperCase(),
      allowedEvents: events.filter((event) => PAYMENT_EVENT_PERMISSIONS[event] && context.can(PAYMENT_EVENT_PERMISSIONS[event])),
      customer: customers.get(row.customerId),
      amount: money(row.amount),
      refunded: money(row.refunds.filter((refund) => refund.settledAt).reduce((sum, refund) => sum + refund.amount, ZERO)),
      // Credit of the customer: on no invoice, and not given back by a refund (PILOT-B5). See unallocated in billing.ts.
      unallocated: money(COUNTING_PAYMENT_STATUSES.includes(row.status) ? row.amount - used - creditRefunded : ZERO),
      receivedOn: row.receivedOn.toISOString().slice(0, 10),
      collectedBy: row.collectedByEmployeeId ? (collectors.get(row.collectedByEmployeeId) ?? null) : null,
      // Null until the worker has made it (PILOT-B5).
      receipt: row.receipt?.file ? fileOf(row.receipt.file, context) : null,
    };
    const allocated = (shown: Map<string, unknown>) =>
      active.flatMap((allocation) => (shown.has(allocation.invoiceId) ? [{ amount: money(allocation.amount), invoice: shown.get(allocation.invoiceId) }] : []));
    Object.defineProperty(payment, "allocations", {
      enumerable: true,
      get: () =>
        active.every((allocation) => invoices.has(allocation.invoiceId))
          ? allocated(invoices)
          : neighbours().then((other) => allocated(new Map([...other.invoices, ...invoices]))),
    });
    const refundOf = (refund: (typeof row.refunds)[number], shown: Map<string, unknown>) => ({
      ...refund,
      amount: money(refund.amount),
      invoice: refund.invoiceId ? (shown.get(refund.invoiceId) ?? null) : null,
      creditNote: refund.creditNote && shown.has(refund.creditNote.invoiceId) ? creditNoteOf(refund.creditNote, shown.get(refund.creditNote.invoiceId) as Record<string, unknown>, context) : null,
    });
    // A refund shows its invoice and credit note only to those who reach the invoice.
    Object.defineProperty(payment, "refunds", {
      enumerable: true,
      get: () =>
        row.refunds.every((refund) => !refund.invoiceId || invoices.has(refund.invoiceId))
          ? row.refunds.map((refund) => refundOf(refund, invoices))
          : neighbours().then((other) => row.refunds.map((refund) => refundOf(refund, new Map([...other.invoices, ...invoices])))),
    });
    setOrder(payment, context, row.orderId, known);
    payments.set(row.id, payment);
  }
  const newestFirst = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime() || String(b.id).localeCompare(String(a.id));
  for (const [id, invoice] of invoices) {
    const paying = [...new Set(allocations.filter((allocation) => allocation.invoiceId === id).map((allocation) => allocation.paymentId))];
    Object.defineProperty(invoice, "payments", {
      enumerable: true,
      get: () =>
        paying.every((paymentId) => payments.has(paymentId))
          ? paying.map((paymentId) => payments.get(paymentId)!).sort(newestFirst)
          : neighbours().then((other) =>
              paying
                .map((paymentId) => payments.get(paymentId) ?? other.payments.get(paymentId))
                .filter((payment): payment is Record<string, unknown> => payment !== undefined)
                .sort(newestFirst),
            ),
    });
  }
  return { invoices, payments };
}

/**
 * The invoices and payments among these that the person reaches: with the read permission of each, in its range.
 * Cost: one read of the oldest location, and one read each of the invoices and the payments, when there are any.
 */
async function reachable(tx: Transaction, context: RequestContext, wanted: { invoiceIds: string[]; paymentIds: string[]; orders: ReadonlyMap<string, unknown> }) {
  const invoiceIds = [...new Set(wanted.invoiceIds)];
  const paymentIds = [...new Set(wanted.paymentIds)];
  const readInvoices = invoiceIds.length > 0 && context.can("invoice.read");
  const readPayments = paymentIds.length > 0 && context.can("payment.read");
  const oldest = readInvoices || readPayments ? await oldestLocationId(tx) : null;
  const invoices = readInvoices
    ? await tx.invoice.findMany({ where: { AND: [{ id: { in: invoiceIds } }, invoicesInRange(scopeFilter(context, "invoice.read"), oldest)] }, select: { id: true } })
    : [];
  const payments = readPayments
    ? await tx.payment.findMany({ where: { AND: [{ id: { in: paymentIds } }, paymentsInRange(scopeFilter(context, "payment.read"), oldest)] }, select: { id: true } })
    : [];
  return { invoiceIds: invoices.map((row) => row.id), paymentIds: payments.map((row) => row.id), orders: wanted.orders };
}

/**
 * What an order shows of money: its invoices, the payments taken for it or put on its invoices, newest first, its
 * balance, and which of its lines are billed. Invoices and payments need their read permission.
 */
export async function billingOfOrders(tx: Transaction, context: RequestContext, shaped: ReadonlyMap<string, unknown>, rows: { id: string; status: string; total: bigint }[]) {
  const ids = rows.map((row) => row.id);
  const invoiceRows = await tx.invoice.findMany({
    where: { orderId: { in: ids } },
    select: { id: true, orderId: true, kind: true, status: true, total: true, balance: true, creditNotes: { select: { amount: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const paymentRows = await tx.payment.findMany({
    where: { OR: [{ orderId: { in: ids } }, { allocations: { some: { invoice: { orderId: { in: ids } } } } }] },
    select: { id: true, orderId: true, status: true, amount: true, allocations: { where: { reversedAt: null }, select: { amount: true, invoice: { select: { orderId: true } } } } },
  });
  const orderLines = await tx.orderLine.findMany({ where: { orderId: { in: ids }, removedAt: null }, select: ORDER_LINE_BILLING });
  const billed = await tx.invoiceLine.findMany({
    where: { orderLineId: { not: null }, invoice: { orderId: { in: ids }, status: { not: "void" } } },
    select: { orderLineId: true },
  });
  const canInvoices = context.can("invoice.read");
  const canPayments = context.can("payment.read");
  // The orders come with their customer, in the same shape as financeGraph gives it.
  const customers = new Map<string, unknown>();
  for (const order of shaped.values()) {
    const customer = (order as { customer?: { id: string } }).customer;
    if (customer) customers.set(customer.id, customer);
  }
  const graph = await financeGraph(tx, context, {
    invoiceIds: canInvoices ? invoiceRows.map((row) => row.id) : [],
    paymentIds: canPayments ? paymentRows.map((row) => row.id) : [],
    orders: shaped,
    customers,
  });
  const result = new Map<string, { invoices: unknown[]; payments: unknown[]; balance: bigint }>();
  for (const order of rows) {
    const invoices = invoiceRows.filter((row) => row.orderId === order.id);
    const payments = paymentRows.filter((row) => row.orderId === order.id || row.allocations.some((allocation) => allocation.invoice.orderId === order.id));
    const forOrder = paymentRows
      .filter((row) => row.orderId === order.id)
      .map((row) => ({ status: row.status, unallocated: row.amount - row.allocations.reduce((sum, allocation) => sum + allocation.amount, ZERO) }));
    result.set(order.id, {
      invoices: canInvoices ? invoices.map((row) => graph.invoices.get(row.id)!) : [],
      payments: canPayments ? payments.map((row) => graph.payments.get(row.id)!).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime()) : [],
      balance: orderBalance(order, invoices.map((invoice) => ({ ...invoice, credited: invoice.creditNotes.reduce((sum, note) => sum + note.amount, ZERO) })), unbilledAmount(orderLines.filter((line) => line.orderId === order.id)), forOrder),
    });
  }
  return { byOrder: result, billedLineIds: new Set(billed.map((line) => line.orderLineId!)) };
}

/** The orders of the shown records, read once, so the main records show their order without another request. */
async function withOrders(tx: Transaction, context: RequestContext, orderIds: (string | null)[], read: (orders: ReadonlyMap<string, unknown>) => ReturnType<typeof financeGraph>) {
  const ids = [...new Set(orderIds.filter((id): id is string => id !== null))];
  const known = context.can("order.read") && ids.length > 0 ? await linkedOrders().byIds(tx, context, ids) : new Map<string, unknown>();
  return read(known);
}

/** The longest range of due days: a year, in a leap year, as the periods of the dashboard. */
const MAX_DUE_DAYS = 366;

/** The calendar days of a range, both included; VALIDATION if it is not one. */
export function daysOfRange(range: { from: string; to: string }): string[] {
  if (!isCalendarDate(range.from) || !isCalendarDate(range.to)) throw new AppError("VALIDATION", "The due days need two dates.");
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1;
  if (days < 1) throw new AppError("VALIDATION", "The due days end before they start.");
  if (days > MAX_DUE_DAYS) throw new AppError("VALIDATION", `The due days are longer than ${MAX_DUE_DAYS} days.`);
  return Array.from({ length: days }, (_, index) => addDays(range.from, index));
}

/**
 * The invoices due on the calendar days of `due`, each in the time zone of the location of its order; one without an
 * order in that of the oldest location, as the list shows its due date (#156, PILOT-F7.D17). One read of the locations.
 */
async function dueWhere(tx: Transaction, due: { from: string; to: string }, oldest: string | null, known?: readonly { id: string; timeZone: string }[]): Promise<Prisma.InvoiceWhereInput> {
  daysOfRange(due);
  const locations = known ?? (await tx.location.findMany({ select: { id: true, timeZone: true } }));
  return {
    OR: locations.map((location) => ({
      dueAt: { gte: zonedToUtcOrThrow(due.from, "00:00", location.timeZone), lt: zonedToUtcOrThrow(addDays(due.to, 1), "00:00", location.timeZone) },
      OR: [{ order: { locationId: location.id } }, location.id === oldest ? { orderId: null } : NONE],
    })),
  };
}

/** The invoices that `invoices` lists with these arguments, in the range of invoice.read. */
export async function invoicesWhere(tx: Transaction, context: RequestContext, args: Record<string, unknown>, known?: { oldest: string | null }): Promise<Prisma.InvoiceWhereInput> {
  const filter = scopeFilter(context, "invoice.read");
  const statuses = (args.status as string[] | null | undefined)?.map((status) => status.toLowerCase());
  checkFilterIds(args.customerId, args.locationId);
  const oldest = known ? known.oldest : await oldestLocationId(tx);
  const locationId = args.locationId ? String(args.locationId) : null;
  return {
    AND: [
      invoicesInRange(filter, oldest),
      statuses?.length ? { status: { in: statuses } } : {},
      args.overdue === true ? { status: { in: UNPAID_STATUSES }, dueAt: { lt: context.now } } : {},
      args.overdue === false ? { NOT: { status: { in: UNPAID_STATUSES }, dueAt: { lt: context.now } } } : {},
      args.customerId ? { customerId: String(args.customerId) } : {},
      locationId ? { OR: [{ order: { locationId } }, locationId === oldest ? { orderId: null } : NONE] } : {},
      args.due ? await dueWhere(tx, args.due as { from: string; to: string }, oldest) : {},
    ],
  };
}

/** The longest range of `dueByDay`: one sum per day, so a week or a month, not a year. */
const DUE_BY_DAY_MAX = 31;

/**
 * The open balance due on each day of `due`, each the sum of the list `invoices(status: OPEN, PARTIALLY_PAID, due: that
 * day)`, so a bar equals its list (PILOT-F7.D17). At most 31 days.
 * Cost: one transaction with the reads of the oldest location and of the locations, then one sum per day.
 */
export async function dueByDay(context: RequestContext, args: { due: { from: string; to: string }; locationId: string | null }, known?: { oldest: string | null }) {
  scopeFilter(context, "invoice.read");
  const days = daysOfRange(args.due);
  if (days.length > DUE_BY_DAY_MAX) throw new AppError("VALIDATION", `The due days are longer than ${DUE_BY_DAY_MAX} days.`);
  return withTenant(context.tenantId, async (tx) => {
    const oldest = known ? known.oldest : await oldestLocationId(tx);
    const locations = await tx.location.findMany({ select: { id: true, timeZone: true } });
    const statuses = UNPAID_STATUSES.map((status) => status.toUpperCase());
    const where = await invoicesWhere(tx, context, { status: statuses, locationId: args.locationId }, { oldest });
    const rows = [];
    for (const date of days) {
      const day = await dueWhere(tx, { from: date, to: date }, oldest, locations);
      const sum = await tx.invoice.aggregate({ where: { AND: [where, day] }, _sum: { balance: true } });
      rows.push({ date, amount: sum._sum.balance ?? ZERO });
    }
    return rows;
  });
}

/**
 * The sum of the balances of the invoices that `invoices` lists with these arguments (PILOT-F7). `known.oldest` is the
 * oldest location, if the caller has read it already.
 */
export async function sumOfInvoiceBalances(context: RequestContext, args: Record<string, unknown>, known?: { oldest: string | null }): Promise<bigint> {
  return withTenant(context.tenantId, async (tx) => (await tx.invoice.aggregate({ where: await invoicesWhere(tx, context, args, known), _sum: { balance: true } }))._sum.balance ?? ZERO);
}

/** How many invoices the block "Unpaid" of the dashboard shows (PILOT-F7.D8). */
export const TOP_UNPAID_MAX = 5;

/**
 * The open invoices that most need money, from the list `invoices(status: OPEN, PARTIALLY_PAID)`: the overdue ones first,
 * the oldest due date first, then the others with the largest balance first (PILOT-F7.D8).
 * Cost: one transaction with up to two reads of ids, then the invoices of the page as `invoices` reads them.
 */
export async function readTopUnpaid(context: RequestContext, args: { locationId: string | null }, known?: { oldest: string | null }) {
  scopeFilter(context, "invoice.read");
  return withTenant(context.tenantId, async (tx) => {
    const where = await invoicesWhere(tx, context, { status: UNPAID_STATUSES.map((status) => status.toUpperCase()), locationId: args.locationId }, known);
    const late = { dueAt: { lt: context.now } };
    // NOT (due_at < now) is NULL for an invoice without a due date, so that one is named on its own (review of #506).
    const overdue = await tx.invoice.findMany({ where: { AND: [where, late] }, select: { id: true, orderId: true }, orderBy: [{ dueAt: "asc" }, { id: "asc" }], take: TOP_UNPAID_MAX });
    const rest =
      overdue.length < TOP_UNPAID_MAX
        ? await tx.invoice.findMany({ where: { AND: [where, { OR: [{ NOT: late }, { dueAt: null }] }] }, select: { id: true, orderId: true }, orderBy: [{ balance: "desc" }, { id: "asc" }], take: TOP_UNPAID_MAX - overdue.length })
        : [];
    const page = [...overdue, ...rest];
    if (page.length === 0) return [];
    const graph = await withOrders(
      tx,
      context,
      page.map((row) => row.orderId),
      (orders) => financeGraph(tx, context, { invoiceIds: page.map((row) => row.id), orders }),
    );
    return page.map((row) => graph.invoices.get(row.id)!);
  });
}

/** `invoices`: newest first, in the range of invoice.read. */
export async function readInvoices(context: RequestContext, args: Record<string, unknown>, options: { countOnly?: boolean } = {}) {
  scopeFilter(context, "invoice.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  return withTenant(context.tenantId, async (tx) => {
    const where = await invoicesWhere(tx, context, args);
    // The numbers on the views ask for the count alone (#359).
    if (options.countOnly) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: await tx.invoice.count({ where }) };
    const rows = await tx.invoice.findMany({
      where,
      select: { id: true, orderId: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = rows.slice(0, first);
    const graph = await withOrders(
      tx,
      context,
      page.map((row) => row.orderId),
      (orders) => financeGraph(tx, context, { invoiceIds: page.map((row) => row.id), orders }),
    );
    const nodes = page.map((row) => graph.invoices.get(row.id)!);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: await tx.invoice.count({ where }) };
  });
}

/** A credit note in the shape of the schema, with its invoice. Its PDF is null until the worker has made it. */
function creditNoteOf(
  note: { amount: bigint; taxTotal: bigint; currency: string; pdfFile: Parameters<typeof fileOf>[0] | null } & Record<string, unknown>,
  invoice: Record<string, unknown>,
  context: RequestContext,
) {
  const { pdfFile, ...rest } = note;
  return { ...rest, amount: moneyOf(note.amount, note.currency), tax: moneyOf(note.taxTotal, note.currency), invoice, pdf: pdfFile ? fileOf(pdfFile, context) : null };
}

/** A credit note with its invoice, when the person reaches the invoice; else null. */
export async function readCreditNote(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  const note = await withTenant(context.tenantId, (tx) => tx.creditNote.findUnique({ where: { id }, select: { invoiceId: true } }));
  if (!note) return null;
  const invoice = (await readInvoice(context, note.invoiceId)) as { creditNotes: { id: string }[] } | null;
  return invoice?.creditNotes.find((entry) => entry.id === id) ?? null;
}

/**
 * Customer.credit (PILOT-B5): money of the customer's received payments that is on no invoice and kept for no order, less
 * refunds of it. Only payments in the person's range of payment.read count; without it the credit is zero.
 * Cost: three reads and one per call of `unallocated`, for each customer shown.
 */
export async function customerCredit(context: RequestContext, customerId: string) {
  return withTenant(context.tenantId, async (tx) => {
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { currency: true } });
    if (!context.can("payment.read")) return moneyOf(ZERO, currency);
    const payments = await tx.payment.findMany({
      where: { AND: [{ customerId, orderId: null, status: { in: COUNTING_PAYMENT_STATUSES } }, paymentsInRange(scopeFilter(context, "payment.read"), await oldestLocationId(tx))] },
      select: { id: true, amount: true },
    });
    const free = await unallocated(tx, payments);
    return moneyOf([...free.values()].reduce((sum, amount) => sum + (amount > ZERO ? amount : ZERO), ZERO), currency);
  });
}

/** One invoice in the range, or null. */
export async function readInvoice(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "invoice.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.invoice.findFirst({ where: { AND: [{ id }, invoicesInRange(filter, await oldestLocationId(tx))] }, select: { id: true, orderId: true } });
    if (!row) return null;
    return (await withOrders(tx, context, [row.orderId], (orders) => financeGraph(tx, context, { invoiceIds: [id], orders }))).invoices.get(id)!;
  });
}

/** The payments that `payments` lists with these arguments, in the range of payment.read. */
export async function paymentsWhere(tx: Transaction, context: RequestContext, args: Record<string, unknown>, known?: { oldest: string | null }): Promise<Prisma.PaymentWhereInput> {
  const filter = scopeFilter(context, "payment.read");
  const statuses = (args.status as string[] | null | undefined)?.map((status) => status.toLowerCase());
  const period = args.period as { from: Date | string; to: Date | string } | null | undefined;
  const oldest = known ? known.oldest : await oldestLocationId(tx);
  checkFilterIds(args.customerId, args.collectedById, args.locationId);
  const locationId = args.locationId ? String(args.locationId) : null;
  return {
    AND: [
      paymentsInRange(filter, oldest),
      statuses?.length ? { status: { in: statuses } } : {},
      args.customerId ? { customerId: String(args.customerId) } : {},
      args.collectedById ? { collectedByEmployeeId: String(args.collectedById) } : {},
      locationId ? paymentsInRange({ scope: "ALL", membershipId: null, employeeId: null, locationIds: [locationId] }, oldest) : {},
      period ? { createdAt: { gte: new Date(period.from), lt: new Date(period.to) } } : {},
    ],
  };
}

/**
 * The money kept of the payments that `payments` lists with these arguments (PILOT-F7): their amounts less their settled
 * refunds (#647). A refund that waits or failed gave nothing back. See sumOfInvoiceBalances. Cost: two sums.
 */
export async function sumOfPayments(context: RequestContext, args: Record<string, unknown>, known?: { oldest: string | null }): Promise<bigint> {
  return withTenant(context.tenantId, async (tx) => {
    const where = await paymentsWhere(tx, context, args, known);
    const received = (await tx.payment.aggregate({ where, _sum: { amount: true } }))._sum.amount ?? ZERO;
    return received - (await refundedOfPayments(tx, where));
  });
}

/** The settled refunds of the payments that match `where`. One sum. */
export async function refundedOfPayments(tx: Transaction, where: Prisma.PaymentWhereInput): Promise<bigint> {
  return (await tx.refund.aggregate({ where: { settledAt: { not: null }, payment: { is: where } }, _sum: { amount: true } }))._sum.amount ?? ZERO;
}

/** `payments`: newest first, in the range of payment.read. `period` is the time the payment was recorded. */
export async function readPayments(context: RequestContext, args: Record<string, unknown>) {
  scopeFilter(context, "payment.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  return withTenant(context.tenantId, async (tx) => {
    const where = await paymentsWhere(tx, context, args);
    const rows = await tx.payment.findMany({
      where,
      select: { id: true, orderId: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = rows.slice(0, first);
    const graph = await withOrders(
      tx,
      context,
      page.map((row) => row.orderId),
      (orders) => financeGraph(tx, context, { paymentIds: page.map((row) => row.id), orders }),
    );
    const nodes = page.map((row) => graph.payments.get(row.id)!);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: await tx.payment.count({ where }) };
  });
}

/** One payment in the range, or null. */
export async function readPayment(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "payment.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.payment.findFirst({ where: { AND: [{ id }, paymentsInRange(filter, await oldestLocationId(tx))] }, select: { id: true, orderId: true } });
    if (!row) return null;
    return (await withOrders(tx, context, [row.orderId], (orders) => financeGraph(tx, context, { paymentIds: [id], orders }))).payments.get(id)!;
  });
}

export { oldestLocationId };
