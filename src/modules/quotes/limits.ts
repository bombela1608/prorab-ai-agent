import { grossOf } from "@/modules/catalog/pricing";
import type { CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { QUOTE_LIMITS, withinLimit, type LimitLine, type QuoteLimit } from "./rules";

// The limits of quotes, also on the lines of orders and invoices (PILOT-B4, decided): above the limit of the person,
// the change is refused with APPROVAL_REQUIRED, and a person whose limit covers it makes it. This file needs no other
// module of the app, so orders and finance can use it without loading quotes.

/**
 * The limit of a person on orders and invoices who has none for quotes, such as a specialist: the prices of the price
 * list without a discount, at any total (decided; for roles other than specialist decided by team in owner's absence,
 * #415).
 */
export const LIST_PRICES_ONLY: QuoteLimit = { discountBasisPoints: BigInt(0), total: null };

/**
 * The key of the system role of a member, or null for AI, other actors and roles a company made: a role a company names
 * "admin" gets no limits of its own (review of #468).
 */
export async function roleOf(scope: Pick<CommandScope, "tx">, type: unknown, id: unknown): Promise<string | null> {
  if (type !== "member" || typeof id !== "string") return null;
  const member = await scope.tx.membership.findUnique({ where: { id }, select: { role: { select: { key: true, isSystem: true } } } });
  return member?.role.isSystem ? member.role.key : null;
}

/** A line of an order or an invoice as the limits see it. A line the person did not change is not checked again. */
export interface CheckedLine {
  catalogItemId: string | null;
  quantity: string;
  unitPrice: bigint;
  discount: bigint;
  changed: boolean;
}

/**
 * APPROVAL_REQUIRED when the person who changes lines of an order or an invoice goes beyond their limit: a changed line
 * below the price list by more than their discount, or a total above their amount that is higher than before. A line
 * without a list price counts against its own quantity times unit price.
 */
export async function beyondLimit(scope: CommandScope, lines: readonly CheckedLine[], total: bigint, before: bigint | null = null): Promise<UserError | null> {
  const role = await roleOf(scope, scope.actor.type, scope.actor.type === "member" ? scope.actor.id : null);
  const limit = (role && QUOTE_LIMITS[role]) || LIST_PRICES_ONLY;
  const changed = lines.filter((line) => line.changed);
  const items = changed.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : []));
  const prices = new Map(
    (
      await scope.tx.catalogItem.findMany({
        where: { id: { in: items } },
        select: { id: true, prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1, select: { amount: true } } },
      })
    ).map((item) => [item.id, item.prices[0]?.amount ?? null]),
  );
  const measured: LimitLine[] = changed.map((line) => {
    const list = (line.catalogItemId ? prices.get(line.catalogItemId) : null) ?? line.unitPrice;
    return { listGross: grossOf(line.quantity, list), charged: grossOf(line.quantity, line.unitPrice) - line.discount };
  });
  // The total counts only when it rises above the limit: an order of the owner can still be changed elsewhere.
  const totalSeen = before !== null && total <= before ? BigInt(0) : total;
  if (withinLimit(limit, measured, totalSeen)) return null;
  return { code: "APPROVAL_REQUIRED", reason: "above_limit", message: "The price or the total is above your limit. Ask a person whose limit covers it.", field: ["input", "lines"] };
}
