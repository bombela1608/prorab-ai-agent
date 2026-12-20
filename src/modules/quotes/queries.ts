import type { Prisma } from "@/generated/prisma/client";
import { moneyOf } from "@/modules/catalog";
import { itemOf } from "@/modules/catalog/queries";
import { customersByIds, LEAD_INCLUDE, leadsInRange, leadsOf } from "@/modules/crm";
import { fileOf } from "@/modules/files/queries";
import { ordersByIds } from "@/modules/orders/queries";
import { memberNames, membershipsByIds } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { checkFilterIds, isUuid } from "@/platform/ids";
import { quoteLinkEnds, recordLink } from "@/platform/links";
import { pageCursor, pageSize } from "@/platform/paging";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { QUOTE } from "@/platform/transitions";
import { actorName } from "@/platform/transitions/history";
import { QUOTE_EVENT_PERMISSIONS, QUOTE_LIMITS, QUOTE_SEND_ACTION, withinLimit } from "./rules";
import { limitLinesOf } from "./workflow";

// Reads of quotes for docs/api/graphql/staff/02-pilot.graphql (PILOT-B4). "Own" quotes of a specialist are those they
// wrote; a member limited to locations sees the quotes of these locations.

const NO_ONE = "00000000-0000-0000-0000-000000000000";
const ZERO = BigInt(0);

/** Quotes in the range of a filter. */
export function quotesInRange(filter: ScopeFilter): Prisma.QuoteWhereInput {
  return {
    AND: [
      filter.scope === "OWN" ? { createdByType: "member", createdById: filter.membershipId ?? NO_ONE } : {},
      filter.locationIds !== null ? { locationId: { in: [...filter.locationIds] } } : {},
    ],
  };
}

const QUOTE_INCLUDE = {
  location: true,
  address: true,
  pdfFile: true,
  lines: { orderBy: { position: "asc" }, include: { catalogItem: { include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } } } } },
} satisfies Prisma.QuoteInclude;
type QuoteRow = Prisma.QuoteGetPayload<{ include: typeof QUOTE_INCLUDE }>;

type RequestRow = Prisma.ApprovalRequestGetPayload<object>;

/**
 * The members who can decide an open request for a quote: active members of a system role whose limit covers the
 * quote, except its author. Cost: one read of the lines and one of the members.
 */
async function approversOf(tx: Transaction, context: RequestContext, request: RequestRow) {
  if (request.decision !== null || (request.expiresAt && request.expiresAt <= context.now)) return [];
  const quote = await tx.quote.findUnique({ where: { id: request.subjectId }, select: { total: true, createdById: true } });
  const excluded = [quote?.createdById, request.requestedById].filter((id): id is string => typeof id === "string");
  if (!quote) return [];
  const lines = await limitLinesOf({ tx }, request.subjectId);
  const roles = Object.keys(QUOTE_LIMITS).filter((key) => withinLimit(QUOTE_LIMITS[key], lines, quote.total));
  const members = await tx.membership.findMany({
    where: { status: "active", role: { isSystem: true, key: { in: roles } }, id: { notIn: excluded } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  const shown = await membershipsByIds(tx, context, members.map((member) => member.id));
  return members.flatMap((member) => shown.get(member.id) ?? []);
}

/** Requests in the shape of the schema. The label of a quote is its number. */
async function requestsOf(tx: Transaction, context: RequestContext, rows: RequestRow[]) {
  if (rows.length === 0) return [];
  const numbers = new Map((await tx.quote.findMany({ where: { id: { in: rows.map((row) => row.subjectId) } }, select: { id: true, number: true } })).map((quote) => [quote.id, quote.number]));
  const names = await memberNames(tx, rows.map((row) => (row.requestedByType === "member" ? row.requestedById : null)));
  const deciders = await membershipsByIds(tx, context, rows.map((row) => row.decidedBy));
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      subject: { type: row.subjectType.toUpperCase(), id: row.subjectId, label: numbers.get(row.subjectId) ?? row.summary },
      requestedBy: { type: row.requestedByType.toUpperCase(), id: row.requestedById, name: (row.requestedById && names.get(row.requestedById)) || actorName(row.requestedByType) },
      decidedBy: row.decidedBy ? (deciders.get(row.decidedBy) ?? null) : null,
      decision: row.decision?.toUpperCase() ?? null,
      approvers: await approversOf(tx, context, row),
    })),
  );
}

/** The leads of quotes that the person may read. */
async function leadsOfQuotes(tx: Transaction, context: RequestContext, rows: QuoteRow[]) {
  const ids = [...new Set(rows.flatMap((row) => (row.leadId ? [row.leadId] : [])))];
  if (ids.length === 0 || !context.can("lead.read")) return new Map<string, unknown>();
  const leads = await tx.lead.findMany({ where: { AND: [{ id: { in: ids } }, leadsInRange(scopeFilter(context, "lead.read"))] }, include: LEAD_INCLUDE });
  return new Map((await leadsOf(tx, context, leads)).map((lead) => [lead.id, lead]));
}

/**
 * The revisions next to quotes that the person may read: the one each quote replaced, and the one that replaced it.
 * They are shaped one level deep, without their own neighbours.
 */
async function revisionsOf(tx: Transaction, context: RequestContext, rows: QuoteRow[]) {
  const none = { before: new Map<string, unknown>(), after: new Map<string, unknown>() };
  if (!context.can("quote.read")) return none;
  const range = quotesInRange(scopeFilter(context, "quote.read"));
  const ids = rows.map((row) => row.id);
  const earlier = rows.flatMap((row) => (row.supersedesId ? [row.supersedesId] : []));
  if (earlier.length === 0 && !rows.some((row) => row.status === "superseded")) return none;
  const linked = await tx.quote.findMany({ where: { AND: [{ OR: [{ id: { in: earlier } }, { supersedesId: { in: ids } }] }, range] }, include: QUOTE_INCLUDE });
  const shaped = new Map((await quotesOf(tx, context, linked, false)).map((quote) => [quote.id, quote]));
  return {
    before: new Map(linked.filter((row) => earlier.includes(row.id)).map((row) => [row.id, shaped.get(row.id)])),
    after: new Map(linked.filter((row) => row.supersedesId && ids.includes(row.supersedesId)).map((row) => [row.supersedesId!, shaped.get(row.id)])),
  };
}

/**
 * Quotes in the shape of the schema. Cost: one read each of customers, leads, requests, revisions and the names of
 * authors. `withRevisions` is false for the neighbours themselves, so the chain is read one step each way.
 */
async function quotesOf(tx: Transaction, context: RequestContext, rows: QuoteRow[], withRevisions = true): Promise<Record<string, unknown>[]> {
  if (rows.length === 0) return [];
  const revisions = withRevisions ? await revisionsOf(tx, context, rows) : { before: new Map<string, unknown>(), after: new Map<string, unknown>() };
  const customers = await customersByIds(tx, context, rows.map((row) => row.customerId));
  const names = await memberNames(tx, rows.map((row) => (row.createdByType === "member" ? row.createdById : null)));
  const leads = await leadsOfQuotes(tx, context, rows);
  // The latest request of each quote: after a rejection it holds the comment, which the author reads here.
  const latest = new Map<string, RequestRow>();
  const requests = await tx.approvalRequest.findMany({
    where: { subjectType: QUOTE.machine, subjectId: { in: rows.map((row) => row.id) }, action: QUOTE_SEND_ACTION },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const request of requests) latest.set(request.subjectId, request);
  // The customer link of each sent quote: two queries for the page, none per quote (PILOT-B4).
  const company = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { id: true, slug: true } });
  const zones = new Map(
    (await tx.location.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.locationId))] } }, select: { id: true, timeZone: true } })).map((location) => [location.id, location.timeZone]),
  );
  // The order of each accepted quote, in the range of order.read: one query for the ids, one for the orders.
  const made = context.can("order.read") ? await tx.salesOrder.findMany({ where: { quoteId: { in: rows.map((row) => row.id) } }, select: { id: true, quoteId: true } }) : [];
  const orderRows = await ordersByIds(tx, context, made.map((order) => order.id));
  const orderOf = new Map(made.flatMap((order) => (order.quoteId && orderRows.has(order.id) ? [[order.quoteId, orderRows.get(order.id)]] : [])));
  const linkOf = (row: QuoteRow) => {
    const zone = zones.get(row.locationId);
    return row.sentAt && zone ? recordLink(company, "q", row.id, row.linkVersion, quoteLinkEnds(row.validUntil, zone), context.now) : null;
  };
  const approvals = new Map((await requestsOf(tx, context, [...latest.values()])).map((request) => [request.subjectId, request]));
  return rows.map((row) => {
    const money = (amount: bigint) => moneyOf(amount, row.currency);
    const events = [...new Set(QUOTE.rows.filter((entry) => entry.from === row.status).map((entry) => entry.event))];
    return {
      ...row,
      status: row.status.toUpperCase(),
      allowedEvents: events.filter((event) => QUOTE_EVENT_PERMISSIONS[event] && context.can(QUOTE_EVENT_PERMISSIONS[event])),
      customer: customers.get(row.customerId),
      lines: row.lines.map((line) => ({
        ...line,
        orderLineId: null,
        catalogItem: line.catalogItem && itemOf(line.catalogItem, row.currency),
        quantity: line.quantity.toString(),
        unitPrice: money(line.unitPrice),
        discount: line.discount > ZERO ? money(line.discount) : null,
        taxRate: line.taxRate.toString(),
        total: money(line.total),
      })),
      subtotal: money(row.subtotal),
      discount: money(row.discountTotal),
      tax: money(row.taxTotal),
      total: money(row.total),
      validUntil: row.validUntil.toISOString().slice(0, 10),
      createdBy: { type: row.createdByType.toUpperCase(), id: row.createdById, name: (row.createdById && names.get(row.createdById)) || actorName(row.createdByType) },
      // Null until the worker has made it, which comes with sending by email (#380).
      pdf: row.pdfFile ? fileOf(row.pdfFile, context) : null,
      lead: (row.leadId && leads.get(row.leadId)) ?? null,
      approval: approvals.get(row.id) ?? null,
      supersedes: (row.supersedesId && revisions.before.get(row.supersedesId)) ?? null,
      supersededBy: revisions.after.get(row.id) ?? null,
      publicUrl: linkOf(row),
      order: orderOf.get(row.id) ?? null,
    };
  });
}

/** `quotes`: newest first, in the range of quote.read. */
export async function readQuotes(context: RequestContext, args: Record<string, unknown>) {
  const filter = scopeFilter(context, "quote.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const statuses = (args.status as string[] | null | undefined)?.map((status) => status.toLowerCase());
  return withTenant(context.tenantId, async (tx) => {
    checkFilterIds(args.customerId, args.leadId);
    const where: Prisma.QuoteWhereInput = {
      AND: [
        quotesInRange(filter),
        statuses?.length ? { status: { in: statuses } } : {},
        args.customerId ? { customerId: String(args.customerId) } : {},
        args.leadId ? { leadId: String(args.leadId) } : {},
      ],
    };
    const rows = await tx.quote.findMany({
      where,
      include: QUOTE_INCLUDE,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = rows.slice(0, first);
    return { nodes: await quotesOf(tx, context, page), pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: await tx.quote.count({ where }) };
  });
}

/** One quote in the range of a permission, or null. */
export async function readQuote(context: RequestContext, id: string, permission = "quote.read") {
  const filter = scopeFilter(context, permission);
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.quote.findFirst({ where: { AND: [{ id }, quotesInRange(filter)] }, include: QUOTE_INCLUDE });
    return row ? ((await quotesOf(tx, context, [row]))[0] ?? null) : null;
  });
}

/**
 * The requests in the range of the person: those of the quotes they may read with the permission, as quotes limit a
 * member to their locations or to their own (review of #481).
 */
async function requestsInRange(tx: Transaction, context: RequestContext, permission: string): Promise<Prisma.ApprovalRequestWhereInput> {
  const filter = scopeFilter(context, permission);
  if (filter.scope !== "OWN" && filter.locationIds === null) return { subjectType: QUOTE.machine };
  const quotes = await tx.quote.findMany({ where: quotesInRange(filter), select: { id: true } });
  return { subjectType: QUOTE.machine, subjectId: { in: quotes.map((quote) => quote.id) } };
}

/**
 * `approvals`: newest first. `open` keeps the requests without a decision that have not ended, as a withdrawn quote ends
 * its request; `mine` keeps those the person asked for (decided by team in owner's absence, #413).
 */
export async function readApprovals(context: RequestContext, args: Record<string, unknown>) {
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const me = context.access?.membershipId ?? NO_ONE;
  return withTenant(context.tenantId, async (tx) => {
    const where: Prisma.ApprovalRequestWhereInput = {
      AND: [
        await requestsInRange(tx, context, "approval.read"),
        args.open ? { decision: null, OR: [{ expiresAt: null }, { expiresAt: { gt: context.now } }] } : {},
        args.mine ? { requestedByType: "member", requestedById: me } : {},
      ],
    };
    const rows = await tx.approvalRequest.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const page = rows.slice(0, first);
    return { nodes: await requestsOf(tx, context, page), pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: await tx.approvalRequest.count({ where }) };
  });
}

/** One request in the range of a permission, or null. */
export async function readApproval(context: RequestContext, id: string, permission = "approval.read") {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.approvalRequest.findFirst({ where: { AND: [{ id }, await requestsInRange(tx, context, permission)] } });
    return row ? ((await requestsOf(tx, context, [row]))[0] ?? null) : null;
  });
}
