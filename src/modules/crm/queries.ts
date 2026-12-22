import type { Prisma } from "@/generated/prisma/client";
import { membershipsByIds, memberNames } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { quotesInRange } from "@/modules/quotes/range";
import { checkFilterIds, isUuid } from "@/platform/ids";
import { inRange, scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { CREATED_EVENT, HOLD_EXPIRED, LEAD } from "@/platform/transitions";
import { formatMoney } from "@/ui/format";
import { actorName } from "@/platform/transitions/history";
import { t, type MessageKey } from "@/ui/messages";
import { searchDigits } from "./rules";
import { pageCursor, pageSize } from "@/platform/paging";

// Reads of customers, leads, sources, pipelines, notes and the timeline for docs/api/graphql/staff/01-mvp.graphql, in
// the shape of the schema. "Own" for a specialist: customers and leads that they own (MVP-B4); MVP-B6 orders add the
// customers of their orders.

const NO_ONE = "00000000-0000-0000-0000-000000000000";

/** Events of a lead that people send through an operation. order_created comes with an order, timers with none. */
const LEAD_OPERATION_EVENTS = new Set(["contact_made", "qualified", "lead_lost", "disqualified", "reopened"]);

export const CUSTOMER_INCLUDE = {
  contacts: { orderBy: [{ kind: "asc" }, { isPrimary: "desc" }, { createdAt: "asc" }] },
  addresses: { where: { archivedAt: null }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.CustomerInclude;
type CustomerRow = Prisma.CustomerGetPayload<{ include: typeof CUSTOMER_INCLUDE }>;

export const LEAD_INCLUDE = { stage: true, source: true, customer: { include: CUSTOMER_INCLUDE } } satisfies Prisma.LeadInclude;
type LeadRow = Prisma.LeadGetPayload<{ include: typeof LEAD_INCLUDE }>;

const money = (amount: bigint, currency: string) => ({ amount, currency });

/** Customers in the range of a filter: "own" are those the person owns, and the customers of the orders they created. */
export function customersInRange(filter: ScopeFilter): Prisma.CustomerWhereInput {
  if (filter.scope !== "OWN") return {};
  const me = filter.membershipId ?? NO_ONE;
  // "Own" for a specialist (docs/milestones/mvp/backend.md, MVP-B7): the customers that they own, and the customers of
  // the orders that they created or whose visits are assigned to them, as ordersInRange of the orders module.
  const assigned = { appointments: { some: { assignments: { some: { employeeId: filter.employeeId ?? NO_ONE } } } } };
  return { OR: [{ ownerMembershipId: me }, { orders: { some: { OR: [{ createdById: me }, assigned] } } }] };
}

/**
 * What the orders module gives to customers and leads: the order that won each lead, and the range of orders. Orders
 * import this module, so they register here when they load, instead of being imported back.
 */
export interface OrderLinks {
  ordersInRange: (filter: ScopeFilter) => Prisma.SalesOrderWhereInput;
  /** The order that won each lead, in the shape of the schema, by lead id. */
  wonBy: (tx: Transaction, context: RequestContext, leadIds: string[]) => Promise<Map<string, unknown>>;
}

let orderLinks: OrderLinks | null = null;

/** Called once by src/modules/orders. */
export function linkOrders(links: OrderLinks): void {
  orderLinks = links;
}

/**
 * What the finance module gives to the timeline of a customer: the range of invoices and payments. Finance imports this
 * module, so it registers here when it loads, as orders do.
 */
export interface FinanceLinks {
  invoicesInRange: (filter: ScopeFilter, oldest: string | null) => Prisma.InvoiceWhereInput;
  paymentsInRange: (filter: ScopeFilter, oldest: string | null) => Prisma.PaymentWhereInput;
  oldestLocationId: (tx: Transaction) => Promise<string | null>;
}

let financeLinks: FinanceLinks | null = null;

/** Called once by src/modules/finance. */
export function linkFinance(links: FinanceLinks): void {
  financeLinks = links;
}

/**
 * Statuses of a payment that holds money, in part when some of it was refunded (PILOT-B5). A payment that is taken back
 * is `failed`, and one refunded in full is `refunded`. The same list as COUNTING_PAYMENT_STATUSES of finance, which
 * imports this module.
 */
const PAYMENT_KEPT = ["succeeded", "partially_refunded", "disputed"];

/** Leads in the range of a filter: "own" are those the person owns. */
export function leadsInRange(filter: ScopeFilter): Prisma.LeadWhereInput {
  return filter.scope === "OWN" ? { ownerMembershipId: filter.membershipId ?? NO_ONE } : {};
}

/** Customers and their contacts in the shape of the schema, with their owners. */
async function customersOf(tx: Transaction, context: RequestContext, rows: CustomerRow[]) {
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { currency: true } });
  const owners = await membershipsByIds(tx, context, rows.map((row) => row.ownerMembershipId));
  const balances = await owedBy(tx, rows.map((row) => row.id));
  const paid = await paidBy(tx, rows.map((row) => row.id));
  return rows.map((row) => customerShape(row, currency, owners, balances.get(row.id) ?? BigInt(0), paid.get(row.id) ?? BigInt(0)));
}

/**
 * What each customer has paid (lifetimeValue of MVP-B6): their payments that are not taken back, less their settled
 * refunds (#647). Two reads.
 */
async function paidBy(tx: Transaction, customerIds: string[]): Promise<Map<string, bigint>> {
  if (customerIds.length === 0) return new Map();
  const kept = { customerId: { in: customerIds }, status: { in: PAYMENT_KEPT } };
  const paid = await tx.payment.groupBy({ by: ["customerId"], where: kept, _sum: { amount: true } });
  const result = new Map(paid.map((entry) => [entry.customerId, entry._sum.amount ?? BigInt(0)]));
  const refunds = await tx.refund.findMany({ where: { settledAt: { not: null }, payment: { is: kept } }, select: { amount: true, payment: { select: { customerId: true } } } });
  for (const refund of refunds) result.set(refund.payment.customerId, (result.get(refund.payment.customerId) ?? BigInt(0)) - refund.amount);
  return result;
}

/**
 * What each customer owes (MVP-B6): the balances of their issued invoices that wait for money, less the money of their
 * payments that is on no invoice: money taken for their orders, such as cash taken at a visit (#244), and their credit
 * (PILOT-B5). Refunds of that money, and settled refunds that took money off an invoice, gave it back (#647). Below zero
 * the company holds money of the customer. Two reads.
 */
async function owedBy(tx: Transaction, customerIds: string[]): Promise<Map<string, bigint>> {
  if (customerIds.length === 0) return new Map();
  const owed = await tx.invoice.groupBy({ by: ["customerId"], where: { customerId: { in: customerIds }, status: { in: ["open", "partially_paid"] } }, _sum: { balance: true } });
  const result = new Map(owed.map((entry) => [entry.customerId, entry._sum.balance ?? BigInt(0)]));
  const taken = await tx.payment.findMany({
    where: { customerId: { in: customerIds }, status: { in: PAYMENT_KEPT } },
    select: {
      customerId: true,
      amount: true,
      allocations: { where: { reversedAt: null }, select: { amount: true } },
      // As unallocated in src/modules/finance/billing.ts: a refund of credit holds its money until it fails.
      refunds: { where: { failedAt: null, OR: [{ invoiceId: null }, { settledAt: { not: null } }] }, select: { amount: true } },
    },
  });
  for (const payment of taken) {
    const open = [...payment.allocations, ...payment.refunds].reduce((left, part) => left - part.amount, payment.amount);
    if (open > BigInt(0)) result.set(payment.customerId, (result.get(payment.customerId) ?? BigInt(0)) - open);
  }
  return result;
}

function customerShape(row: CustomerRow, currency: string, owners: Map<string, unknown>, balance: bigint, paid: bigint) {
  return {
    ...row,
    kind: row.kind.toUpperCase(),
    contacts: row.contacts.map((contact) => ({ ...contact, kind: contact.kind.toUpperCase() })),
    addresses: row.addresses,
    owner: row.ownerMembershipId ? (owners.get(row.ownerMembershipId) ?? null) : null,
    balance: money(balance, currency),
    lifetimeValue: money(paid, currency),
  };
}

/** The search of customers: parts of the name, the phone or the email. */
export function customerSearch(search: string): Prisma.CustomerWhereInput {
  const digits = searchDigits(search);
  return {
    OR: [
      { displayName: { contains: search, mode: "insensitive" } },
      { contacts: { some: { valueNormalized: { contains: search.toLowerCase() } } } },
      ...(digits ? [{ contacts: { some: { kind: "phone", valueNormalized: { contains: digits } } } }] : []),
    ],
  };
}

/** The customers that `customers` lists with this filter: without archived or merged ones, in the range of customer.read. */
export function customersWhere(context: RequestContext, filterArg: unknown): Prisma.CustomerWhereInput {
  const filter = scopeFilter(context, "customer.read");
  const input = (filterArg ?? {}) as { search?: string | null; ownerId?: string | null; kind?: string | null; created?: { from: Date | string; to: Date | string } | null };
  checkFilterIds(input.ownerId);
  const search = input.search?.trim() ?? "";
  return {
    AND: [
      customersInRange(filter),
      { archivedAt: null, mergedIntoId: null },
      input.ownerId ? { ownerMembershipId: input.ownerId } : {},
      input.kind ? { kind: input.kind.toLowerCase() } : {},
      search ? customerSearch(search) : {},
      input.created ? { createdAt: { gte: new Date(input.created.from), lt: new Date(input.created.to) } } : {},
    ],
  };
}

/** `customers`: by name, without archived ones, in the range of customer.read. */
export async function readCustomers(context: RequestContext, args: Record<string, unknown>) {
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const where = customersWhere(context, args.filter);
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.customer.findMany({ where, include: CUSTOMER_INCLUDE, orderBy: [{ displayName: "asc" }, { id: "asc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await customersOf(tx, context, rows.slice(0, first));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.customer.count({ where }) };
  });
}

/** One customer in the range, archived ones too, so their page stays. Null otherwise. */
export async function readCustomer(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "customer.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.customer.findFirst({ where: { AND: [{ id }, customersInRange(filter)] }, include: CUSTOMER_INCLUDE });
    return row ? (await customersOf(tx, context, [row]))[0] : null;
  });
}

/**
 * The number of leads on the board of each of these stages: disqualified leads keep their stage but are not on the
 * board. Only the stages of the leads shown are counted, so one lead costs one stage (#124).
 */
async function stageCounts(tx: Transaction, filter: ScopeFilter, stageIds: readonly string[]): Promise<Map<string, number>> {
  const groups = await tx.lead.groupBy({ by: ["stageId"], where: { AND: [leadsInRange(filter), { stageId: { in: [...new Set(stageIds)] }, status: { not: "disqualified" } }] }, _count: { _all: true } });
  return new Map(groups.map((group) => [group.stageId, group._count._all]));
}

function stageShape(stage: LeadRow["stage"], counts: Map<string, number>) {
  return { ...stage, leadStatus: stage.leadStatus.toUpperCase(), leadCount: counts.get(stage.id) ?? 0 };
}

/**
 * The ids among these customers that the person may read. Customers have no location, so only the range "own" limits
 * them. Cost: one read for the range "own", none otherwise.
 */
async function readableCustomers(tx: Transaction, context: RequestContext, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0 || !context.can("customer.read")) return new Set();
  const filter = scopeFilter(context, "customer.read");
  if (filter.scope !== "OWN") return new Set(ids);
  const rows = await tx.customer.findMany({ where: { AND: [{ id: { in: ids } }, customersInRange(filter)] }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

/** Leads in the shape of the schema. MVP-B6 orders fill `order`. A customer that the person may not read is null. */
export async function leadsOf(tx: Transaction, context: RequestContext, all: LeadRow[], options: { orders?: Map<string, unknown> } = {}) {
  if (all.length === 0) return [];
  const filter = scopeFilter(context, "lead.read");
  const readable = await readableCustomers(tx, context, all.flatMap((row) => (row.customer ? [row.customer.id] : [])));
  const rows = all.map((row) => (row.customer && !readable.has(row.customer.id) ? { ...row, customer: null } : row));
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { currency: true } });
  const counts = await stageCounts(tx, filter, rows.map((row) => row.stageId));
  const owners = await membershipsByIds(tx, context, [...rows.map((row) => row.ownerMembershipId), ...rows.map((row) => row.customer?.ownerMembershipId ?? null)]);
  const canManage = context.can("lead.manage");
  const won = rows.filter((row) => row.status === "won").map((row) => row.id);
  const orders = options.orders ?? (orderLinks && won.length > 0 && context.can("order.read") ? await orderLinks.wonBy(tx, context, won) : new Map());
  const customerIds = rows.flatMap((row) => (row.customer ? [row.customer.id] : []));
  const balances = await owedBy(tx, customerIds);
  const paid = await paidBy(tx, customerIds);
  return rows.map((row) => {
    const events = canManage ? [...new Set(LEAD.rows.filter((entry) => entry.from === row.status && LEAD_OPERATION_EVENTS.has(entry.event)).map((entry) => entry.event))] : [];
    return {
      ...row,
      status: row.status.toUpperCase(),
      allowedEvents: events,
      stage: stageShape(row.stage, counts),
      source: row.source,
      customer: row.customer ? customerShape(row.customer, currency, owners, balances.get(row.customer.id) ?? BigInt(0), paid.get(row.customer.id) ?? BigInt(0)) : null,
      owner: row.ownerMembershipId ? (owners.get(row.ownerMembershipId) ?? null) : null,
      estimatedValue: row.estimatedValue === null ? null : money(row.estimatedValue, row.currency),
      order: orders.get(row.id) ?? null,
    };
  });
}

/** The search of leads: parts of the name, the phone, the email or the need. */
export function leadSearch(search: string): Prisma.LeadWhereInput {
  const digits = searchDigits(search);
  return {
    OR: [
      { contactName: { contains: search, mode: "insensitive" } },
      { contactEmail: { contains: search.toLowerCase() } },
      { need: { contains: search, mode: "insensitive" } },
      { contactPhone: { contains: digits || search } },
    ],
  };
}

/**
 * `leads`: newest first, or oldest first with `sort`, in the range of lead.read. `period` finds the leads created in it,
 * `quoted` those with a sent quote (needs quote.read).
 * `staleSince` finds the leads with no change since then, ordered by their last change (PILOT-F7.D18).
 * `countOnly` reads the count alone, for the numbers of the dashboard (PILOT-F7).
 */
export async function readLeads(context: RequestContext, args: Record<string, unknown>, options: { countOnly?: boolean } = {}) {
  const filter = scopeFilter(context, "lead.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const input = (args.filter ?? {}) as {
    pipelineId?: string | null;
    status?: string[] | null;
    stageId?: string | null;
    ownerId?: string | null;
    sourceId?: string | null;
    search?: string | null;
    period?: { from: Date | string; to: Date | string } | null;
    quoted?: boolean | null;
    staleSince?: Date | string | null;
  };
  // Whether a lead has a sent quote is read from its quotes in the range of quote.read (PILOT-F7.D16, review of #542).
  if (input.quoted != null && !context.can("quote.read")) throw new AppError("FORBIDDEN", "Filtering by quotes needs quote.read.");
  const sent: Prisma.QuoteWhereInput | null = input.quoted != null ? { AND: [quotesInRange(scopeFilter(context, "quote.read")), { sentAt: { not: null } }] } : null;
  checkFilterIds(input.pipelineId, input.stageId, input.ownerId, input.sourceId);
  const search = input.search?.trim() ?? "";
  const where: Prisma.LeadWhereInput = {
    AND: [
      leadsInRange(filter),
      input.pipelineId ? { stage: { pipelineId: input.pipelineId } } : {},
      input.status?.length ? { status: { in: input.status.map((status) => status.toLowerCase()) } } : {},
      input.stageId ? { stageId: input.stageId } : {},
      input.ownerId ? { ownerMembershipId: input.ownerId } : {},
      input.sourceId ? { sourceId: input.sourceId } : {},
      search ? leadSearch(search) : {},
      input.period ? { createdAt: { gte: new Date(input.period.from), lt: new Date(input.period.to) } } : {},
      sent && input.quoted === true ? { quotes: { some: sent } } : {},
      sent && input.quoted === false ? { quotes: { none: sent } } : {},
      input.staleSince ? { updatedAt: { lt: new Date(input.staleSince) } } : {},
    ],
  };
  if (options.countOnly) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: await withTenant(context.tenantId, (tx) => tx.lead.count({ where })) };
  const direction = args.sort === "OLDEST_FIRST" ? "asc" : "desc";
  return withTenant(context.tenantId, async (tx) => {
    const order: Prisma.LeadOrderByWithRelationInput[] = input.staleSince ? [{ updatedAt: direction }, { id: direction }] : [{ createdAt: direction }, { id: direction }];
    const rows = await tx.lead.findMany({ where, include: LEAD_INCLUDE, orderBy: order, take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await leadsOf(tx, context, rows.slice(0, first));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.lead.count({ where }) };
  });
}

/** One lead in the range, or null. */
export async function readLead(context: RequestContext, id: string) {
  const filter = scopeFilter(context, "lead.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.lead.findFirst({ where: { AND: [{ id }, leadsInRange(filter)] }, include: LEAD_INCLUDE });
    return row ? (await leadsOf(tx, context, [row]))[0] : null;
  });
}

/** `leadSources`: by name. */
export async function readLeadSources(context: RequestContext) {
  scopeFilter(context, "lead.read");
  return withTenant(context.tenantId, (tx) => tx.leadSource.findMany({ orderBy: [{ createdAt: "asc" }, { name: "asc" }] }));
}

/** `pipelines`: the default first, each with its stages in their order and the leads on the board of each. */
export async function readPipelines(context: RequestContext) {
  const filter = scopeFilter(context, "lead.read");
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.pipeline.findMany({ include: { stages: { orderBy: { position: "asc" } } }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
    const counts = await stageCounts(tx, filter, rows.flatMap((row) => row.stages.map((stage) => stage.id)));
    return rows.map((row) => ({ ...row, stages: row.stages.map((stage) => stageShape(stage, counts)) }));
  });
}

/**
 * Records that have notes, with the permissions whose range decides who reaches them: `read` to see the notes, `manage`
 * to add one. See "Subjects" in docs/api/README.md#graphql-conventions. Orders keep the notes of visits (MVP-B7, F8).
 */
export const NOTE_SUBJECTS = {
  LEAD: { read: "lead.read", manage: "lead.manage" },
  CUSTOMER: { read: "customer.read", manage: "customer.manage" },
  SALES_ORDER: { read: "order.read", manage: "order.manage" },
} as const;
export type NoteSubjectType = keyof typeof NOTE_SUBJECTS;
export const isNoteSubject = (type: string): type is NoteSubjectType => Object.hasOwn(NOTE_SUBJECTS, type);

/**
 * The label of a subject that the person reaches with the permission, or null if it is unknown, outside their range,
 * or the person lacks the permission.
 */
export async function subjectLabel(tx: Transaction, context: RequestContext, type: NoteSubjectType, id: string, permission: string): Promise<string | null> {
  if (!context.can(permission)) return null;
  const filter = scopeFilter(context, permission);
  if (type === "LEAD") {
    const lead = await tx.lead.findFirst({ where: { AND: [{ id }, leadsInRange(filter)] }, select: { contactName: true, contactPhone: true, contactEmail: true } });
    return lead && (lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? "");
  }
  if (type === "SALES_ORDER") {
    if (!orderLinks) throw new Error("src/modules/orders is not loaded, so notes of orders cannot be read.");
    const order = await tx.salesOrder.findFirst({ where: { AND: [{ id }, orderLinks.ordersInRange(filter)] }, select: { number: true } });
    return order?.number ?? null;
  }
  const customer = await tx.customer.findFirst({ where: { AND: [{ id }, customersInRange(filter)] }, select: { displayName: true } });
  return customer?.displayName ?? null;
}

/** Notes in the shape of the schema, with the names of their authors. */
export async function notesOf(tx: Transaction, rows: { id: string; subjectType: string; subjectId: string; authorMembershipId: string; body: string; createdAt: Date; updatedAt: Date; version: number }[], labels: Map<string, string>) {
  const names = await memberNames(tx, rows.map((row) => row.authorMembershipId));
  return rows.map((row) => ({
    ...row,
    subject: { type: row.subjectType.toUpperCase(), id: row.subjectId, label: labels.get(row.subjectId) ?? "" },
    author: { type: "MEMBER", id: row.authorMembershipId, name: names.get(row.authorMembershipId) ?? "" },
  }));
}

/** `notes` of a lead or customer, newest first. A subject outside the range has none. */
export async function readNotes(context: RequestContext, args: { subject: { type: string; id: string }; first?: number | null; after?: string | null }) {
  scopeFilter(context, "note.read");
  const { type, id } = args.subject;
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: 0 };
  if (!isNoteSubject(type) || !isUuid(id)) return empty;
  return withTenant(context.tenantId, async (tx) => {
    const label = await subjectLabel(tx, context, type, id, NOTE_SUBJECTS[type].read);
    if (label === null) return empty;
    const where = { subjectType: type.toLowerCase(), subjectId: id };
    const rows = await tx.note.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await notesOf(tx, rows.slice(0, first), new Map([[id, label]]));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.note.count({ where }) };
  });
}

/** Events of an invoice that are not on the timeline: its draft, a draft thrown away, and the due date passing. */
const INVOICE_HIDDEN_EVENTS = [CREATED_EVENT, "discarded", "due_date_passed"] as const;

/**
 * The changes of each kind that the timeline shows, by entity type of state_transition: a draft invoice joins when it is
 * issued, and a payment when it is received. The dashboard's recent activity shows the same (PILOT-F7.D10).
 */
export const TIMELINE_SHOWN = {
  lead: {},
  sales_order: {},
  invoice: { event: { notIn: [...INVOICE_HIDDEN_EVENTS] } },
  payment: { event: { not: CREATED_EVENT } },
} as const satisfies Record<string, Prisma.StateTransitionWhereInput>;
const INVOICE_ISSUED = "issued";
const PAYMENT_RECEIVED = "recorded_offline";
const PAYMENT_RETURNED = "payment_returned";

/** An entry of an invoice or a payment on the timeline of a customer. */
function moneyEntry(row: { id: string; entityType: string; entityId: string; event: string; toState: string; occurredAt: Date }, label: string, actor: TimelineEntry["actor"]): TimelineEntry {
  const invoice = row.entityType === "invoice";
  const status = t(`status.${invoice ? "invoice" : "payment"}.${row.toState.toUpperCase()}` as never);
  let title: string;
  if (invoice) title = row.event === INVOICE_ISSUED ? t("timeline.invoiceIssued", { number: label }) : t("timeline.invoiceStatus", { number: label, status });
  else if (row.event === PAYMENT_RECEIVED) title = t("timeline.paymentReceived", { amount: label });
  else if (row.event === PAYMENT_RETURNED) title = t("timeline.paymentReturned", { amount: label });
  else title = t("timeline.paymentStatus", { amount: label, status });
  return {
    id: row.id,
    kind: `${invoice ? "invoice" : "payment"}.${row.event === INVOICE_ISSUED ? "issued" : "status"}`,
    title,
    subject: { type: invoice ? "INVOICE" : "PAYMENT", id: row.entityId, label },
    actor,
    occurredAt: row.occurredAt,
  };
}

/**
 * Visit events that are not on the timeline: a hold is not a booking yet, and a change of who comes says nothing to the
 * customer's story (#244).
 */
const VISIT_HIDDEN_EVENTS = [CREATED_EVENT, HOLD_EXPIRED, "reassigned"] as const;
const VISIT_HELD = "held";
const VISIT_CANCELLED = "cancelled";
const VISIT_TITLES: Record<string, MessageKey> = { confirmed: "timeline.visitBooked", rescheduled: "timeline.visitMoved" };

/** An entry of a visit on the timeline of a customer, named by its order. */
function visitEntry(row: { id: string; entityId: string; event: string; toState: string; occurredAt: Date }, order: string, actor: TimelineEntry["actor"]): TimelineEntry {
  const titled = VISIT_TITLES[row.event];
  const status = t(`status.appointment.${row.toState.toUpperCase()}` as never);
  return {
    id: row.id,
    kind: `visit.${titled ? row.event : "status"}`,
    title: titled ? t(titled, { number: order }) : t("timeline.visitStatus", { number: order, status }),
    subject: { type: "APPOINTMENT", id: row.entityId, label: order },
    actor,
    occurredAt: row.occurredAt,
  };
}

/** A change of status of a lead, an order, an invoice or a payment, worded for the timeline. `label` names the record. */
export function transitionEntry(row: { id: string; entityType: string; entityId: string; event: string; toState: string; occurredAt: Date }, label: string, actor: TimelineEntry["actor"]): TimelineEntry {
  if (row.entityType === "invoice" || row.entityType === "payment") return moneyEntry(row, label, actor);
  const order = row.entityType === "sales_order";
  const status = t(`status.${order ? "salesOrder" : "lead"}.${row.toState.toUpperCase()}` as never);
  return {
    id: row.id,
    kind: `${order ? "order" : "lead"}.${row.event === "created" ? "created" : "status"}`,
    title: order
      ? row.event === "created"
        ? t("timeline.orderCreated", { number: label })
        : t("timeline.orderStatus", { number: label, status })
      : row.event === "created"
        ? t("timeline.leadCreated")
        : t("timeline.leadStatus", { status }),
    subject: { type: order ? "SALES_ORDER" : "LEAD", id: row.entityId, label },
    actor,
    occurredAt: row.occurredAt,
  };
}

export interface TimelineEntry {
  id: string;
  kind: string;
  title: string;
  subject: { type: string; id: string; label: string };
  actor: { type: string; id: string | null; name: string };
  occurredAt: Date;
}

/** Between the time and the id of a timeline cursor. */
const PLACE_SEPARATOR = "_";

/** The time and id of a timeline cursor, or null when it is not one. */
function timelinePlace(cursor: string): { at: number; id: string } | null {
  const [time, id, ...rest] = cursor.split(PLACE_SEPARATOR);
  const at = Date.parse(time ?? "");
  return rest.length === 0 && id && isUuid(id) && !Number.isNaN(at) ? { at, id } : null;
}

/**
 * `customerTimeline`, newest first: created leads and orders, changes of their status, the visits of those orders,
 * issued invoices and their changes, payments, and notes on the customer and its leads. Each person sees only entries in
 * their range. Cost: one transaction with up to nine reads; the entries of one customer are few, so they are joined in
 * memory.
 */
export async function readTimeline(context: RequestContext, args: { customerId: string; first?: number | null; after?: string | null }) {
  scopeFilter(context, "customer.read");
  const leadFilter = context.can("lead.read") ? scopeFilter(context, "lead.read") : null;
  const first = pageSize(args.first);
  const after = args.after ?? null;
  return withTenant(context.tenantId, async (tx) => {
    const customer = await subjectLabel(tx, context, "CUSTOMER", args.customerId, "customer.read");
    if (customer === null) throw new AppError("NOT_FOUND", "No customer has this id.");
    const leads = leadFilter
      ? await tx.lead.findMany({ where: { AND: [{ customerId: args.customerId }, leadsInRange(leadFilter)] }, select: { id: true, contactName: true, contactPhone: true, contactEmail: true } })
      : [];
    const orders =
      orderLinks && context.can("order.read")
        ? await tx.salesOrder.findMany({ where: { AND: [{ customerId: args.customerId }, orderLinks.ordersInRange(scopeFilter(context, "order.read"))] }, select: { id: true, number: true } })
        : [];
    // The visits of the orders in range, for those who see the calendar (#244).
    const visits = context.can("schedule.read") && orders.length > 0
      ? await tx.appointment.findMany({ where: { orderId: { in: orders.map((order) => order.id) } }, select: { id: true, orderId: true } })
      : [];
    const finance = financeLinks;
    const oldest = finance && (context.can("invoice.read") || context.can("payment.read")) ? await finance.oldestLocationId(tx) : null;
    const invoices =
      finance && context.can("invoice.read")
        ? await tx.invoice.findMany({ where: { AND: [{ customerId: args.customerId }, finance.invoicesInRange(scopeFilter(context, "invoice.read"), oldest)] }, select: { id: true, number: true } })
        : [];
    const payments =
      finance && context.can("payment.read")
        ? await tx.payment.findMany({ where: { AND: [{ customerId: args.customerId }, finance.paymentsInRange(scopeFilter(context, "payment.read"), oldest)] }, select: { id: true, amount: true, currency: true } })
        : [];
    const labels = new Map<string, string>([
      [args.customerId, customer],
      ...invoices.map((invoice) => [invoice.id, invoice.number ?? ""] as [string, string]),
      ...payments.map((payment) => [payment.id, formatMoney(payment.amount, payment.currency)] as [string, string]),
      ...leads.map((lead) => [lead.id, lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? ""] as [string, string]),
      ...orders.map((order) => [order.id, order.number] as [string, string]),
    ]);
    const orderOfVisit = new Map(visits.map((visit) => [visit.id, labels.get(visit.orderId ?? "") ?? ""]));
    const transitions = await tx.stateTransition.findMany({
      where: {
        OR: [
          { entityType: "lead", entityId: { in: leads.map((lead) => lead.id) } },
          { entityType: "sales_order", entityId: { in: orders.map((order) => order.id) } },
          // A draft is not on the timeline: an invoice joins it when it is issued.
          { entityType: "invoice", entityId: { in: invoices.map((invoice) => invoice.id) }, ...TIMELINE_SHOWN.invoice },
          { entityType: "payment", entityId: { in: payments.map((payment) => payment.id) }, ...TIMELINE_SHOWN.payment },
          { entityType: "appointment", entityId: { in: visits.map((visit) => visit.id) }, event: { notIn: [...VISIT_HIDDEN_EVENTS] }, NOT: { fromState: VISIT_HELD, toState: VISIT_CANCELLED } },
        ],
      },
    });
    const notes = context.can("note.read")
      ? await tx.note.findMany({ where: { OR: [{ subjectType: "customer", subjectId: args.customerId }, { subjectType: "lead", subjectId: { in: leads.map((lead) => lead.id) } }] } })
      : [];
    const names = await memberNames(tx, [...transitions.map((row) => row.actorId), ...notes.map((note) => note.authorMembershipId)]);
    const actor = (type: string, id: string | null) => ({ type: type.toUpperCase(), id, name: (id && names.get(id)) || actorName(type) });
    const isVisit = (row: { entityType: string }) => row.entityType === "appointment";
    const entries: TimelineEntry[] = [
      ...transitions.filter((row) => !isVisit(row)).map((row) => transitionEntry(row, labels.get(row.entityId) ?? "", actor(row.actorType, row.actorId))),
      ...transitions.filter(isVisit).map((row) => visitEntry(row, orderOfVisit.get(row.entityId) ?? "", actor(row.actorType, row.actorId))),
      ...notes.map((note) => ({
        id: note.id,
        kind: "note",
        title: note.body,
        subject: { type: note.subjectType.toUpperCase(), id: note.subjectId, label: labels.get(note.subjectId) ?? "" },
        actor: actor("member", note.authorMembershipId),
        occurredAt: note.createdAt,
      })),
    ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || (a.id < b.id ? 1 : -1));
    // The cursor is the place of the last entry shown, its time and id: an entry that left the list meanwhile (a lead
    // linked elsewhere, a range changed) still marks where the next page starts (#124).
    const place = after === null ? null : timelinePlace(after);
    if (after !== null && !place) throw new AppError("VALIDATION", "The cursor is not valid.");
    const start = place ? entries.findIndex((entry) => entry.occurredAt.getTime() < place.at || (entry.occurredAt.getTime() === place.at && entry.id < place.id)) : 0;
    const from = start === -1 ? entries.length : start;
    const nodes = entries.slice(from, from + first);
    const last = nodes.at(-1);
    return { nodes, pageInfo: { hasNextPage: from + first < entries.length, endCursor: last ? `${last.occurredAt.toISOString()}${PLACE_SEPARATOR}${last.id}` : null }, totalCount: entries.length };
  });
}

/** True if a record is in the range of a permission, for the lead and customer an operation names. */
export function leadInRange(filter: ScopeFilter, lead: { ownerMembershipId: string | null }): boolean {
  return inRange(filter, { memberships: [lead.ownerMembershipId] });
}

/** Customers by id in the shape of the schema, archived ones too, as documents show them. Cost: two queries. */
export async function customersByIds(tx: Transaction, context: RequestContext, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, Awaited<ReturnType<typeof customersOf>>[number]>();
  const rows = await tx.customer.findMany({ where: { id: { in: [...new Set(ids)] } }, include: CUSTOMER_INCLUDE });
  return new Map((await customersOf(tx, context, rows)).map((customer) => [customer.id, customer]));
}
