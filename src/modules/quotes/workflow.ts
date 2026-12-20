import type { CommandScope } from "@/platform/commands";
import { grossOf } from "@/modules/catalog/pricing";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, endOfDayInZone } from "@/platform/time/zones";
import { created, QUOTE, startTimer, type Effect, type Guard, type RecordRow } from "@/platform/transitions";
import { QUOTE_LIMITS, QUOTE_SEND_ACTION, QUOTE_VALID_DAYS, VALIDITY_ELAPSED, withinLimit, type LimitLine } from "./rules";

// Guards and effects of the quote workflow (docs/state-machines.md#quote), PILOT-B4. The rows are in
// src/platform/transitions/definitions.ts. Sending the email with the PDF and the link, and the events to the lead,
// follow in the next parts of the story (#380).

/**
 * The lines of a quote as the limits see them: the list price of the service, and what the line charges. A line without
 * a list price is measured against its own quantity times unit price, so its discount still counts.
 */
async function limitLinesOf(scope: CommandScope, quoteId: string): Promise<LimitLine[]> {
  const lines = await scope.tx.quoteLine.findMany({
    where: { quoteId },
    include: { catalogItem: { include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } } } },
  });
  return lines.map((line) => {
    const quantity = line.quantity.toString();
    const listPrice = line.catalogItem?.prices[0]?.amount ?? line.unitPrice;
    return { listGross: grossOf(quantity, listPrice), charged: grossOf(quantity, line.unitPrice) - line.discount };
  });
}

/** The key of the role of a member, or null for AI and other actors, who always need an approval. */
async function roleOf(scope: CommandScope, type: unknown, id: unknown): Promise<string | null> {
  if (type !== "member" || typeof id !== "string") return null;
  const member = await scope.tx.membership.findUnique({ where: { id }, select: { role: { select: { key: true } } } });
  return member?.role.key ?? null;
}

/**
 * The quote stays within the limits of its author and of the member who sends it: then it is sent without an approval.
 * Both count, so nobody sends a draft under the higher limit of someone else (review of #468).
 */
export const withinAuthorLimits: Guard = async ({ scope, record }) => {
  const lines = await limitLinesOf(scope, record.id);
  const total = BigInt(record.total as bigint);
  for (const role of [await roleOf(scope, record.created_by_type, record.created_by_id), await roleOf(scope, scope.actor.type, scope.actor.type === "member" ? scope.actor.id : null)]) {
    if (!withinLimit(role ? QUOTE_LIMITS[role] : undefined, lines, total)) {
      return { code: "GUARD_FAILED", reason: "approval_required", message: "The quote is above the limits of its author or of its sender." };
    }
  }
  return null;
};

/** The time zone of the location of a quote. */
async function zoneOf(scope: CommandScope, record: RecordRow): Promise<string> {
  return (await scope.tx.location.findUniqueOrThrow({ where: { id: String(record.location_id) }, select: { timeZone: true } })).timeZone;
}

/** Sending freezes the quote: it is sent now, and ends at the end of its last day in the time zone of its location. */
export const freezeAndStartValidity: Effect = async ({ scope, record }) => {
  await scope.tx.quote.update({ where: { id: record.id }, data: { sentAt: scope.now, updatedAt: scope.now } });
  const lastDay = (record.valid_until as Date).toISOString().slice(0, 10);
  await startTimer(scope, { workflow: QUOTE, id: record.id }, VALIDITY_ELAPSED, endOfDayInZone(lastDay, await zoneOf(scope, record)));
};

/** A quote above the limits of its author asks for an approval. Who can decide is worked out when it is read. */
export const askForApproval: Effect = async ({ scope, record }) => {
  await scope.tx.approvalRequest.create({
    data: {
      id: newId(),
      tenantId: scope.tenantId,
      subjectType: QUOTE.machine,
      subjectId: record.id,
      action: QUOTE_SEND_ACTION,
      summary: `${String(record.number)} · ${String(record.total)} ${String(record.currency)}`,
      requestedByType: scope.actor.type,
      requestedById: scope.actor.type === "member" ? scope.actor.id : null,
      createdAt: scope.now,
      updatedAt: scope.now,
    },
  });
};

/** A withdrawn quote needs no decision any more: its open request ends now. */
export const endOpenApproval: Effect = async ({ scope, record }) => {
  await scope.tx.approvalRequest.updateMany({
    where: { subjectType: QUOTE.machine, subjectId: record.id, action: QUOTE_SEND_ACTION, decision: null },
    data: { expiresAt: scope.now, updatedAt: scope.now },
  });
};

/**
 * Revising a sent quote makes the next revision as a draft: the same number, customer, location and lines, valid for
 * the usual time from today (decided by team in owner's absence, #380), and naming the quote it replaces.
 */
export const makeNextRevision: Effect = async ({ scope, record }) => {
  const { tx, tenantId, now } = scope;
  const sent = await tx.quote.findUniqueOrThrow({ where: { id: record.id }, include: { lines: { orderBy: { position: "asc" } } } });
  const zone = await zoneOf(scope, record);
  const id = newId();
  await tx.quote.create({
    data: {
      id,
      tenantId,
      number: sent.number,
      revision: sent.revision + 1,
      leadId: sent.leadId,
      customerId: sent.customerId,
      locationId: sent.locationId,
      addressId: sent.addressId,
      status: QUOTE.initial,
      validUntil: new Date(`${addDays(dateInZone(now, zone), QUOTE_VALID_DAYS)}T00:00:00Z`),
      subtotal: sent.subtotal,
      discountTotal: sent.discountTotal,
      taxTotal: sent.taxTotal,
      total: sent.total,
      currency: sent.currency,
      message: sent.message,
      supersedesId: sent.id,
      createdByType: scope.actor.type,
      createdById: scope.actor.type === "member" ? scope.actor.id : null,
      createdAt: now,
      updatedAt: now,
    },
  });
  await tx.quoteLine.createMany({
    data: sent.lines.map((line) => ({ ...line, id: newId(), quoteId: id, createdAt: now, updatedAt: now, version: 1 })),
  });
  await created(scope, { workflow: QUOTE, id });
};
