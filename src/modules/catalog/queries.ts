import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError, type UserError } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { dateInZone } from "@/platform/time/zones";
import { calculatePrice, grossOf, normalQuantity, quantityProblem, type PriceTotals } from "./pricing";
import { STANDARD_TAX_CATEGORY } from "./rules";
import { pageCursor, pageSize } from "@/platform/paging";

// Reads of services, price lists, tax rates and prices for docs/api/graphql/staff/01-mvp.graphql, in the shape of the
// schema. Money is { amount, currency } with the amount in cents.

const ITEM_INCLUDE = { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } } satisfies Prisma.CatalogItemInclude;
type ItemRow = Prisma.CatalogItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

export const moneyOf = (amount: bigint, currency: string) => ({ amount, currency });
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

/** What pricing needs of the company: its currency and the country of its tax rates. */
export interface Company {
  currency: string;
  country: string;
}

async function companyOf(tx: Transaction, tenantId: string): Promise<Company> {
  return tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true, country: true } });
}

async function currencyOf(tx: Transaction, tenantId: string): Promise<string> {
  return (await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } })).currency;
}

/** A service in the shape of the schema, with its price of the list "Standard" as `basePrice`. */
export function itemOf(row: ItemRow, currency: string) {
  const base = row.prices[0];
  return { ...row, kind: row.kind.toUpperCase(), place: row.kind === "service" ? (row.place?.toUpperCase() ?? null) : null, basePrice: base ? moneyOf(base.amount, currency) : null };
}

/** `catalogItems`: by name. Without `archived` archived ones too; `false` only items in use, `true` only archived ones (#10). */
export async function readCatalogItems(context: RequestContext, args: Record<string, unknown>) {
  scopeFilter(context, "catalog.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const search = typeof args.search === "string" ? args.search.trim() : "";
  const where: Prisma.CatalogItemWhereInput = {
    ...(typeof args.kind === "string" ? { kind: args.kind.toLowerCase() } : {}),
    ...(typeof args.archived === "boolean" ? { archivedAt: args.archived ? { not: null } : null } : {}),
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { sku: { contains: search, mode: "insensitive" } }] } : {}),
  };
  return withTenant(context.tenantId, async (tx) => {
    const currency = await currencyOf(tx, context.tenantId);
    const rows = await tx.catalogItem.findMany({
      where,
      include: ITEM_INCLUDE,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const nodes = rows.slice(0, first);
    return {
      nodes: nodes.map((row) => itemOf(row, currency)),
      pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null },
      totalCount: await tx.catalogItem.count({ where }),
    };
  });
}

/** One service, or null. */
export async function readCatalogItem(context: RequestContext, id: string) {
  scopeFilter(context, "catalog.read");
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.catalogItem.findUnique({ where: { id }, include: ITEM_INCLUDE });
    return row && itemOf(row, await currencyOf(tx, context.tenantId));
  });
}

/** `priceLists`: the list "Standard" first, then by name, each with its prices. */
const PRICE_LIST_INCLUDE = {
  location: true,
  prices: { include: { catalogItem: { include: ITEM_INCLUDE } }, orderBy: [{ catalogItem: { name: "asc" } }, { minQuantity: "asc" }] },
} satisfies Prisma.PriceListInclude;

/** A price list in the shape of the schema. */
function priceListOf(row: Prisma.PriceListGetPayload<{ include: typeof PRICE_LIST_INCLUDE }>) {
  return {
    ...row,
    validFrom: day(row.validFrom),
    validTo: day(row.validTo),
    prices: row.prices.map((price) => ({ item: itemOf(price.catalogItem, row.currency), amount: moneyOf(price.amount, row.currency), minQuantity: price.minQuantity.toString() })),
  };
}

export async function readPriceLists(context: RequestContext, args: Record<string, unknown>) {
  scopeFilter(context, "catalog.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.priceList.findMany({
      include: PRICE_LIST_INCLUDE,
      orderBy: [{ isDefault: "desc" }, { name: "asc" }, { id: "asc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const nodes = rows.slice(0, first).map(priceListOf);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.priceList.count() };
  });
}

/** One price list, as a change answers with it. */
export async function readPriceList(context: RequestContext, id: string) {
  scopeFilter(context, "catalog.read");
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.priceList.findUnique({ where: { id }, include: PRICE_LIST_INCLUDE });
    return row ? priceListOf(row) : null;
  });
}

/** A tax rate in the shape of the schema. */
export function taxRateOf(row: { validFrom: Date; rate: Prisma.Decimal } & Record<string, unknown>) {
  return { ...row, rate: row.rate.toString(), validFrom: day(row.validFrom) };
}

/** `taxRates`: the newest first day first. */
export async function readTaxRates(context: RequestContext) {
  scopeFilter(context, "catalog.read");
  const rows = await withTenant(context.tenantId, (tx) => tx.taxRate.findMany({ orderBy: [{ validFrom: "desc" }, { taxCategory: "asc" }] }));
  return rows.map(taxRateOf);
}

/**
 * The tax rate of a category valid on a day: the newest first day on or before it, in the country of the company.
 * Zero if the company has none, which only a company made before MVP-B6 can be.
 */
export async function rateOn(tx: Transaction, tenantId: string, date: string, taxCategory: string = STANDARD_TAX_CATEGORY, known: { country: string } | null = null): Promise<string> {
  const { country } = known ?? (await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { country: true } }));
  const row = await tx.taxRate.findFirst({
    where: { jurisdiction: country, taxCategory, validFrom: { lte: new Date(date) }, OR: [{ validTo: null }, { validTo: { gte: new Date(date) } }] },
    orderBy: { validFrom: "desc" },
  });
  return row ? row.rate.toString() : "0";
}

/** A line of a document to price, as DocumentLineInput and OrderLineInput carry it. */
export interface LineInput {
  id?: string | null;
  catalogItemId?: string | null;
  description?: string | null;
  quantity: string;
  unitPrice?: { amount: bigint; currency: string } | null;
  discount?: { amount: bigint; currency: string } | null;
}

/** Longest description of a line. See "Texts" in docs/milestones/README.md#values. */
const DESCRIPTION_MAX = 2000;

export interface PricedLines {
  totals: PriceTotals;
  /** Each line as it is stored: the copied name, price and rate of its service. */
  lines: { id: string; catalogItemId: string | null; item: ItemRow | null; description: string; quantity: string; unitPrice: bigint; discount: bigint; taxRate: string; total: bigint }[];
}

/**
 * Prices lines the way an order copies them: the name, price and tax rate of the service, the price of the list
 * "Standard" unless a person enters another, and the rate valid today in the time zone of the location. Returns the
 * errors at the fields `[...prefix, index, field]` instead, if a line is not valid. Only services exist in the MVP.
 */
export async function priceLines(
  tx: Transaction,
  tenantId: string,
  lines: readonly LineInput[],
  options: { at: Date; timeZone: string; prefix: string[]; company?: Company },
): Promise<PricedLines | UserError[]> {
  // The company is read once for all lines, or given by a caller that has read it already (#132).
  const company = options.company ?? (await companyOf(tx, tenantId));
  const { currency } = company;
  const itemIds = [...new Set(lines.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : [])))];
  const items = new Map((await tx.catalogItem.findMany({ where: { id: { in: itemIds } }, include: ITEM_INCLUDE })).map((item) => [item.id, item]));
  const date = dateInZone(options.at, options.timeZone);
  const rates = new Map<string, string>();
  const errors: UserError[] = [];
  const invalid = (index: number, field: string, message: string, reason = "invalid") => errors.push({ code: "VALIDATION", reason, message, field: [...options.prefix, String(index), field] });

  if (lines.length === 0) errors.push({ code: "VALIDATION", reason: "required", message: "Add at least one service.", field: options.prefix });
  const priced: Omit<PricedLines["lines"][number], "total">[] = [];
  for (const [index, line] of lines.entries()) {
    const item = line.catalogItemId ? items.get(line.catalogItemId) : undefined;
    if (!line.catalogItemId || !item || item.kind !== "service") {
      invalid(index, "catalogItemId", "Choose a service.", line.catalogItemId ? "invalid" : "required");
      continue;
    }
    // An archived service is no longer offered: a new line cannot have it, while a line that has it already stays (#132).
    if (item.archivedAt && !line.id) {
      invalid(index, "catalogItemId", "The service is archived. Choose another one.", "archived");
      continue;
    }
    const quantityIssue = quantityProblem(line.quantity);
    if (quantityIssue) invalid(index, "quantity", "The quantity must be above zero, with up to four decimals.", quantityIssue);
    const basePrice = item.prices[0]?.amount ?? null;
    const unitPrice = line.unitPrice ? line.unitPrice.amount : basePrice;
    if (unitPrice === null) invalid(index, "unitPrice", "The service has no price. Enter one.", "required");
    else if (unitPrice < BigInt(0)) invalid(index, "unitPrice", "The price cannot be negative.");
    if (line.unitPrice && line.unitPrice.currency !== currency) invalid(index, "unitPrice", "The price must be in the currency of the company.", "wrong_currency");
    const discount = line.discount?.amount ?? BigInt(0);
    if (line.discount && line.discount.currency !== currency) invalid(index, "discount", "The discount must be in the currency of the company.", "wrong_currency");
    if (discount < BigInt(0)) invalid(index, "discount", "The discount cannot be negative.");
    else if (!quantityIssue && unitPrice !== null && unitPrice >= BigInt(0) && discount > grossOf(line.quantity, unitPrice)) {
      invalid(index, "discount", "The discount is more than the price of the line.", "too_high");
    }
    const description = line.description?.trim() || item.name;
    if (description.length > DESCRIPTION_MAX) invalid(index, "description", "The description is too long.", "too_long");
    if (!rates.has(item.taxCategory)) rates.set(item.taxCategory, await rateOn(tx, tenantId, date, item.taxCategory, company));
    if (!quantityIssue && unitPrice !== null) {
      priced.push({
        id: line.id && isUuid(line.id) ? line.id : newId(),
        catalogItemId: item.id,
        item,
        description,
        quantity: normalQuantity(line.quantity),
        unitPrice,
        discount,
        taxRate: rates.get(item.taxCategory)!,
      });
    }
  }
  if (errors.length > 0) return errors;
  const totals = calculatePrice(priced);
  return { totals, lines: priced.map((line, index) => ({ ...line, total: totals.lines[index].total })) };
}

/** A priced line in the shape of DocumentLine. */
export function documentLineOf(line: PricedLines["lines"][number], currency: string) {
  return {
    id: line.id,
    orderLineId: null,
    catalogItem: line.item && itemOf(line.item, currency),
    description: line.description,
    quantity: line.quantity,
    unitPrice: moneyOf(line.unitPrice, currency),
    discount: line.discount > BigInt(0) ? moneyOf(line.discount, currency) : null,
    taxRate: line.taxRate,
    total: moneyOf(line.total, currency),
  };
}

/**
 * `pricing`: the prices of lines without saving anything, as an order would copy them now. Invalid lines end the
 * request with VALIDATION, because a query has no payload for errors. The rate is the one of `at`, else of now, in the
 * time zone of the location, else of the company.
 */
export async function readPricing(context: RequestContext, input: { locationId?: string | null; at?: Date | null; lines: LineInput[] }) {
  scopeFilter(context, "catalog.read");
  return withTenant(context.tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { currency: true, country: true, timeZone: true } });
    const location = input.locationId && isUuid(input.locationId) ? await tx.location.findUnique({ where: { id: input.locationId }, select: { timeZone: true } }) : null;
    if (input.locationId && !location) throw new AppError("VALIDATION", "The location does not exist.");
    // A price check belongs to no order: every line is new, also one that names an id (code review of #320).
    const lines = input.lines.map((line) => ({ ...line, id: null }));
    const result = await priceLines(tx, context.tenantId, lines, { at: input.at ?? context.now, timeZone: location?.timeZone ?? tenant.timeZone, prefix: ["input", "lines"], company: tenant });
    if (Array.isArray(result)) throw new AppError("VALIDATION", result.map((error) => error.message).join(" "));
    const money = (amount: bigint) => moneyOf(amount, tenant.currency);
    return {
      lines: result.lines.map((line) => documentLineOf(line, tenant.currency)),
      subtotal: money(result.totals.subtotal),
      discount: money(result.totals.discount),
      tax: money(result.totals.tax),
      total: money(result.totals.total),
    };
  });
}

/** The skills that services need, by service, for CatalogItem.requirements. One read for all of them. */
export async function requirementsOfItems(tenantId: string, itemIds: readonly string[]) {
  const rows = await withTenant(tenantId, (tx) =>
    tx.serviceRequirement.findMany({ where: { catalogItemId: { in: [...itemIds] } }, include: { skill: true }, orderBy: [{ skill: { name: "asc" } }, { id: "asc" }] }),
  );
  const requirements = new Map<string, { skill: (typeof rows)[number]["skill"]; resourceKind: string | null; quantity: number }[]>();
  for (const row of rows) requirements.set(row.catalogItemId, [...(requirements.get(row.catalogItemId) ?? []), { skill: row.skill, resourceKind: row.resourceKind, quantity: row.quantity }]);
  return requirements;
}
