import type { Prisma } from "@/generated/prisma/client";
import { moneyOf } from "@/modules/catalog";
import { billingOfOrders } from "@/modules/finance/queries";
import { UNPAID_STATUSES } from "@/modules/finance/rules";
import { fileOf } from "@/modules/files/queries";
import { portalQuoteOf } from "@/modules/quotes/portal";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { isUuid } from "@/platform/ids";
import { pageCursor, pageSize } from "@/platform/paging";
import { withTenant } from "@/platform/tenancy";

// The reads of a signed-in customer (PILOT-B7 part 1). Every read takes the customer from the session and adds it to its
// filter, so the id of another customer's record answers as an unknown one (done when 1). Drafts, internal notes, other
// customers and the phones of employees are not read at all.

/** Statuses of quotes that a customer never sees: before sending. */
const UNSENT_QUOTES = ["draft", "pending_approval"];
/** Statuses of invoices that a customer never sees. */
const UNISSUED_INVOICES = ["draft"];
/** Visits that are not yet booked: a held time is the company's, not the customer's. */
const UNBOOKED_VISITS = ["held"];
/** Orders whose cancelling is over: the work started or the order ended. */
const CLOSED_ORDERS = ["in_progress", "completed", "closed", "cancelled"];

function customerOf(context: RequestContext): string {
  if (context.actor.type !== "customer" || !context.actor.id) throw new Error("A portal read needs a signed-in customer.");
  return context.actor.id;
}

const newestFirst = [{ createdAt: "desc" as const }, { id: "desc" as const }];

/** A page of rows read with one more than asked, in the shape of a connection. */
function pageOf<T extends { id: string }>(rows: T[], first: number, shape: (row: T) => unknown) {
  const nodes = rows.slice(0, first);
  return { nodes: nodes.map(shape), pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null } };
}

const paging = (args: Record<string, unknown>) => {
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  return { first, take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) };
};

/** The profile of the signed-in customer: name, the email of the login, the main phone, language and addresses. Cost: one read with contacts and addresses, one of the login. */
export async function readProfile(context: RequestContext) {
  const customerId = customerOf(context);
  return withTenant(context.tenantId, async (tx) => {
    const customer = await tx.customer.findUniqueOrThrow({
      where: { id: customerId },
      include: { contacts: { where: { kind: "phone" }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], take: 1 }, addresses: { where: { archivedAt: null }, orderBy: { createdAt: "asc" } } },
    });
    const account = await tx.customerAccount.findFirst({ where: { customerId, sessionsEndedAt: null }, orderBy: { updatedAt: "desc" }, select: { email: true } });
    return {
      __typename: "Profile",
      id: customer.id,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
      version: customer.version,
      displayName: customer.displayName,
      email: account?.email ?? "",
      phone: customer.contacts[0]?.value ?? null,
      locale: customer.locale,
      addresses: customer.addresses.map((row) => ({ id: row.id, label: row.label, address: row.address, accessNotes: row.accessNotes })),
    };
  });
}

/** The sent quotes of the customer, the newest first. Cost: one read with the lines. */
export async function readQuotes(context: RequestContext, args: Record<string, unknown>) {
  const customerId = customerOf(context);
  const { first, ...page } = paging(args);
  return withTenant(context.tenantId, async (tx) => {
    const where = { customerId, status: { notIn: UNSENT_QUOTES } };
    const rows = await tx.quote.findMany({ where, include: { lines: { orderBy: { position: "asc" } } }, orderBy: newestFirst, ...page });
    return { ...pageOf(rows, first, (row) => portalQuoteOf(row)), totalCount: await tx.quote.count({ where }) };
  });
}

const INVOICE_INCLUDE = { lines: { orderBy: { position: "asc" } }, pdfFile: true } satisfies Prisma.InvoiceInclude;

function invoiceOf(row: Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>, context: RequestContext) {
  const money = (amount: bigint) => moneyOf(amount, row.currency);
  const invoice: Record<string, unknown> = {
    __typename: "Invoice",
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    number: row.number ?? "",
    status: row.status.toUpperCase(),
    isOverdue: UNPAID_STATUSES.includes(row.status) && row.dueAt !== null && row.dueAt < context.now,
    lines: row.lines.map((line) => ({ description: line.description, quantity: line.quantity.toString(), unitPrice: money(line.unitPrice), total: money(line.total) })),
    total: money(row.total),
    balance: money(row.balance),
    dueAt: row.dueAt,
    // Card payments come with PILOT-B5.
    canPay: false,
    lastPayment: null,
  };
  // The link of the PDF is made only when the page asks for it.
  const file = row.pdfFile ? fileOf(row.pdfFile, context) : null;
  Object.defineProperty(invoice, "pdfUrl", { enumerable: true, get: () => (file ? file.downloadUrl : null) });
  return invoice;
}

/** The issued invoices of the customer, the newest first; with `unpaidOnly` those with a balance. Cost: one read with the lines and files. */
export async function readInvoices(context: RequestContext, args: Record<string, unknown>) {
  const customerId = customerOf(context);
  const { first, ...page } = paging(args);
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.invoice.findMany({
      where: { customerId, status: args.unpaidOnly ? { in: UNPAID_STATUSES } : { notIn: UNISSUED_INVOICES } },
      include: INVOICE_INCLUDE,
      orderBy: newestFirst,
      ...page,
    });
    return pageOf(rows, first, (row) => invoiceOf(row, context));
  });
}

/**
 * What cancelling an order costs now. The rule of the company comes with PILOT-B6 (late cancelling, #451); until then
 * the company decides each open order (ASK), and an order whose work started or that ended is CLOSED.
 */
function cancellationOf(status: string, started: boolean) {
  return { rule: CLOSED_ORDERS.includes(status) || started ? "CLOSED" : "ASK", fee: null, freeUntil: null, requestedAt: null };
}

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] || null;

/** Orders in the shape of the portal schema, with their lines, booked visits and balance. Cost: three reads, and the reads of billingOfOrders. */
async function ordersOf(tx: Transaction, context: RequestContext, rows: Prisma.SalesOrderGetPayload<object>[]) {
  const ids = rows.map((row) => row.id);
  const lines = await tx.orderLine.findMany({ where: { orderId: { in: ids }, removedAt: null }, orderBy: { position: "asc" } });
  const visits = await tx.appointment.findMany({
    where: { orderId: { in: ids }, status: { notIn: UNBOOKED_VISITS } },
    orderBy: { startsAt: "asc" },
    include: { assignments: { where: { isLead: true }, select: { employee: { select: { fullName: true } } } } },
  });
  const shaped = new Map(rows.map((row) => [row.id, { id: row.id }]));
  const billing = await billingOfOrders(tx, context, shaped, rows);
  return rows.map((row) => {
    const money = (amount: bigint) => moneyOf(amount, row.currency);
    const own = lines.filter((line) => line.orderId === row.id);
    const serviceNames = own.map((line) => line.description);
    const orderVisits = visits.filter((visit) => visit.orderId === row.id);
    const started = orderVisits.some((visit) => visit.startedAt !== null);
    return {
      __typename: "Order",
      id: row.id,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      version: row.version,
      number: row.number,
      status: row.status.toUpperCase(),
      lines: own.map((line) => ({ description: line.description, quantity: line.quantity.toString(), unitPrice: money(line.unitPrice), total: money(line.total) })),
      total: money(row.total),
      balance: money(billing.byOrder.get(row.id)!.balance),
      appointments: orderVisits.map((visit) => ({
        id: visit.id,
        status: visit.status.toUpperCase(),
        startsAt: visit.startsAt,
        endsAt: visit.endsAt,
        serviceNames,
        orderNumber: row.number,
        // Moving a visit comes with PILOT-B6.
        canReschedule: false,
        cancellation: cancellationOf(row.status, visit.startedAt !== null),
        specialistName: visit.assignments[0] ? firstName(visit.assignments[0].employee.fullName) : null,
        specialistPhotoUrl: null,
      })),
      cancellation: cancellationOf(row.status, started),
    };
  });
}

/** The orders of the customer, the newest first. Cost: one read, and the reads of ordersOf. */
export async function readOrders(context: RequestContext, args: Record<string, unknown>) {
  const customerId = customerOf(context);
  const { first, ...page } = paging(args);
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.salesOrder.findMany({ where: { customerId }, orderBy: newestFirst, ...page });
    const shown = rows.slice(0, first);
    return { nodes: await ordersOf(tx, context, shown), pageInfo: { hasNextPage: rows.length > first, endCursor: shown.at(-1)?.id ?? null } };
  });
}

/** One order of the customer, or null for an unknown id and for the order of someone else. */
export async function readOrder(context: RequestContext, id: string) {
  const customerId = customerOf(context);
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.salesOrder.findFirst({ where: { id, customerId } });
    return row ? (await ordersOf(tx, context, [row]))[0] : null;
  });
}
