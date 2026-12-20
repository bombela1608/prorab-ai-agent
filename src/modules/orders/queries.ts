import type { Prisma } from "@/generated/prisma/client";
import { itemOf } from "@/modules/catalog/queries";
import { customersByIds, LEAD_INCLUDE, leadsInRange, leadsOf } from "@/modules/crm";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { SALES_ORDER } from "@/platform/transitions";
import { searchDigits } from "@/modules/crm/rules";
import { billingOfOrders } from "@/modules/finance";
import { OPEN_STATUSES, visitsOfOrders } from "@/modules/schedule";
import { ORDER_EVENT_PERMISSIONS, REQUEST_EXPIRED } from "./rules";
import { pageSize } from "@/platform/paging";

// Reads of orders for docs/api/graphql/staff/01-mvp.graphql, in the shape of the schema. "Own" for a specialist: orders
// they created, and orders with a visit of their employee (MVP-B7). A member limited to locations sees the orders of
// these locations.

const NO_ONE = "00000000-0000-0000-0000-000000000000";

const ORDER_INCLUDE = {
  location: true,
  source: true,
  address: true,
  lead: { include: LEAD_INCLUDE },
  lines: { where: { removedAt: null }, orderBy: { position: "asc" }, include: { catalogItem: { include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } } } } },
} satisfies Prisma.SalesOrderInclude;
type OrderRow = Prisma.SalesOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Orders in the range of a filter. */
export function ordersInRange(filter: ScopeFilter): Prisma.SalesOrderWhereInput {
  return {
    AND: [
      filter.scope === "OWN"
        ? { OR: [{ createdById: filter.membershipId ?? NO_ONE }, { appointments: { some: { assignments: { some: { employeeId: filter.employeeId ?? NO_ONE } } } } }] }
        : {},
      filter.locationIds !== null ? { locationId: { in: [...filter.locationIds] } } : {},
    ],
  };
}

const money = (amount: bigint, currency: string) => ({ amount, currency });

/** Orders in the shape of the schema. */
export async function ordersOf(tx: Transaction, context: RequestContext, rows: OrderRow[]) {
  if (rows.length === 0) return [];
  const customers = await customersByIds(tx, context, rows.map((row) => row.customerId));
  // The lead of an order names this order; reading the order of each lead again would never end.
  // Only a lead in the reader's range of lead.read shows, as `lead` would answer for it.
  const ofOrders = rows.flatMap((row) => (row.lead ? [row.lead] : []));
  const readable = context.can("lead.read") && ofOrders.length > 0
    ? new Set((await tx.lead.findMany({ where: { AND: [{ id: { in: ofOrders.map((lead) => lead.id) } }, leadsInRange(scopeFilter(context, "lead.read"))] }, select: { id: true } })).map((lead) => lead.id))
    : new Set<string>();
  const leads = readable.size > 0 ? await leadsOf(tx, context, ofOrders.filter((lead) => readable.has(lead.id)), { orders: new Map() }) : [];
  const timers = await tx.timer.findMany({
    where: { entityType: "sales_order", entityId: { in: rows.filter((row) => row.status === "requested").map((row) => row.id) }, event: REQUEST_EXPIRED, doneAt: null },
    select: { entityId: true, fireAt: true },
  });
  const ends = new Map(timers.map((timer) => [timer.entityId, timer.fireAt]));
  const shaped = rows.map((row) => {
    const events = [...new Set(SALES_ORDER.rows.filter((entry) => entry.from === row.status).map((entry) => entry.event))].filter(
      (event) => ORDER_EVENT_PERMISSIONS[event] && context.can(ORDER_EVENT_PERMISSIONS[event]),
    );
    return {
      ...row,
      status: row.status.toUpperCase(),
      holdReason: row.holdReason?.toUpperCase() ?? null,
      allowedEvents: events,
      customer: customers.get(row.customerId),
      lead: leads.find((lead) => lead.id === row.leadId) ?? null,
      lines: row.lines.map((line) => ({
        ...line,
        catalogItem: line.catalogItem && itemOf(line.catalogItem, row.currency),
        quantity: line.quantity.toString(),
        fulfilledQuantity: line.fulfilledQuantity.toString(),
        unitPrice: money(line.unitPrice, row.currency),
        discount: line.discount > BigInt(0) ? money(line.discount, row.currency) : null,
        taxRate: line.taxRate.toString(),
        total: money(line.total, row.currency),
        fulfilment: line.fulfilment.toUpperCase(),
        // Set below from the invoices.
        isBilled: false,
      })),
      expiresAt: row.status === "requested" ? (ends.get(row.id) ?? null) : null,
      total: money(row.total, row.currency),
      // Visits, invoices, payments and the balance are added below.
      balance: money(row.total, row.currency),
      appointments: [] as unknown[],
      invoices: [] as unknown[],
      payments: [] as unknown[],
    };
  });
  for (const order of shaped) if (order.lead) (order.lead as { order: unknown }).order = order;
  // The visits of each order name the order itself, so they are not read twice.
  const visits = await visitsOfOrders(tx, context, new Map(shaped.map((order) => [order.id, order])));
  for (const order of shaped) order.appointments = visits.get(order.id) ?? [];
  const billing = await billingOfOrders(tx, context, new Map(shaped.map((order) => [order.id, order])), rows);
  for (const order of shaped) {
    const money = billing.byOrder.get(order.id)!;
    order.invoices = money.invoices;
    order.payments = money.payments;
    order.balance = { amount: money.balance, currency: order.currency };
    for (const line of order.lines) line.isBilled = billing.billedLineIds.has(line.id);
  }
  return shaped;
}

const periodOf = (value: unknown) => {
  const { from, to } = value as { from: Date | string; to: Date | string };
  return { from: new Date(from), to: new Date(to) };
};

/** Orders by id in the range of order.read, in the shape of the schema. Visits show their order with it. */
export async function ordersByIds(tx: Transaction, context: RequestContext, ids: readonly string[]): Promise<Map<string, unknown>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.salesOrder.findMany({ where: { AND: [{ id: { in: [...ids] } }, ordersInRange(scopeFilter(context, "order.read"))] }, include: ORDER_INCLUDE });
  return new Map((await ordersOf(tx, context, rows)).map((order) => [order.id, order]));
}

/** The search of orders: parts of the number or the name of the job, or of the name, phone or email of the customer. */
function orderSearch(search: string): Prisma.SalesOrderWhereInput {
  const digits = searchDigits(search);
  return {
    OR: [
      { number: { contains: search, mode: "insensitive" } },
      { name: { contains: search, mode: "insensitive" } },
      { customer: { displayName: { contains: search, mode: "insensitive" } } },
      { customer: { contacts: { some: { valueNormalized: { contains: search.toLowerCase() } } } } },
      ...(digits ? [{ customer: { contacts: { some: { kind: "phone", valueNormalized: { contains: digits } } } } }] : []),
    ],
  };
}

/**
 * `orders`: newest first, in the range of order.read. `period` finds orders with a visit in it; `needsVisit` finds
 * confirmed and started orders without an open visit; `unbilled` finds completed orders with a line on no invoice.
 */
export async function readOrders(context: RequestContext, args: Record<string, unknown>, options: { countOnly?: boolean } = {}) {
  const filter = scopeFilter(context, "order.read");
  const first = pageSize(args.first);
  const after = args.after == null ? null : String(args.after);
  if (after !== null && !isUuid(after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  const input = (args.filter ?? {}) as { status?: string[] | null; customerId?: string | null; locationId?: string | null; period?: unknown; needsVisit?: boolean | null; unbilled?: boolean | null; completedIn?: unknown; search?: string | null };
  // The columns are UUIDs: anything else is the caller's mistake, which the database would answer as an internal error.
  for (const id of [input.customerId, input.locationId]) if (id && !isUuid(id)) throw new AppError("VALIDATION", "An id of the filter is not valid.");
  const search = input.search?.trim() ?? "";
  const where: Prisma.SalesOrderWhereInput = {
    AND: [
      ordersInRange(filter),
      input.status?.length ? { status: { in: input.status.map((status) => status.toLowerCase()) } } : {},
      input.customerId ? { customerId: input.customerId } : {},
      input.locationId ? { locationId: input.locationId } : {},
      input.period ? { appointments: { some: { startsAt: { lt: periodOf(input.period).to }, endsAt: { gt: periodOf(input.period).from } } } } : {},
      input.completedIn ? { completedAt: { gte: periodOf(input.completedIn).from, lt: periodOf(input.completedIn).to } } : {},
      input.needsVisit ? { status: { in: ["confirmed", "in_progress"] }, appointments: { none: { status: { in: OPEN_STATUSES } } } } : {},
      input.unbilled ? { status: "completed", lines: { some: { removedAt: null, invoiceLines: { none: { invoice: { status: { not: "void" } } } } } } } : {},
      search ? orderSearch(search) : {},
    ],
  };
  return withTenant(context.tenantId, async (tx) => {
    // The numbers on the views ask for the count alone (#359).
    if (options.countOnly) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: await tx.salesOrder.count({ where }) };
    const rows = await tx.salesOrder.findMany({ where, include: ORDER_INCLUDE, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await ordersOf(tx, context, rows.slice(0, first));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.salesOrder.count({ where }) };
  });
}

/** One order in the range, or null. */
export async function readOrder(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "order.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.salesOrder.findFirst({ where: { AND: [{ id }, ordersInRange(filter)] }, include: ORDER_INCLUDE });
    return row ? (await ordersOf(tx, context, [row]))[0] : null;
  });
}

/**
 * The order that won each lead: the first one made with it. It shows only if it is in the person's range; a later order
 * of the lead never takes its place (#126). Cost: one query of ids, and the winners in range read in full.
 */
export async function ordersWinning(tx: Transaction, context: RequestContext, leadIds: string[]): Promise<Map<string, unknown>> {
  const candidates = await tx.salesOrder.findMany({ where: { leadId: { in: leadIds } }, select: { id: true, leadId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const first = new Map<string, string>();
  for (const row of candidates) if (row.leadId && !first.has(row.leadId)) first.set(row.leadId, row.id);
  if (first.size === 0) return new Map();
  const rows = await tx.salesOrder.findMany({ where: { AND: [{ id: { in: [...first.values()] } }, ordersInRange(scopeFilter(context, "order.read"))] }, include: ORDER_INCLUDE });
  const shaped = await ordersOf(tx, context, rows);
  return new Map(shaped.map((order) => [order.leadId as string, order]));
}
