import type { Prisma } from "@/generated/prisma/client";
import { moneyOf } from "@/modules/catalog";
import { itemOf } from "@/modules/catalog/queries";
import { customersByIds } from "@/modules/crm";
import { fileOf } from "@/modules/files/queries";
import { memberNames } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { checkFilterIds, isUuid } from "@/platform/ids";
import { pageCursor, pageSize } from "@/platform/paging";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { QUOTE } from "@/platform/transitions";
import { actorName } from "@/platform/transitions/history";
import { QUOTE_EVENT_PERMISSIONS } from "./rules";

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

/** Quotes in the shape of the schema. Cost: one read each of customers and of the names of their authors. */
async function quotesOf(tx: Transaction, context: RequestContext, rows: QuoteRow[]) {
  if (rows.length === 0) return [];
  const customers = await customersByIds(tx, context, rows.map((row) => row.customerId));
  const names = await memberNames(tx, rows.map((row) => (row.createdByType === "member" ? row.createdById : null)));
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
      // The signed link, the lead, the order of an accepted quote, the approval and the chain of revisions come with the
      // next parts of the story (#380).
      publicUrl: null,
      lead: null,
      order: null,
      approval: null,
      supersedes: null,
      supersededBy: null,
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
