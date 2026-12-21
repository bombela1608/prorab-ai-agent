import type { CommandScope } from "@/platform/commands";
import { grossOf } from "@/modules/catalog/pricing";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, endOfDayInZone } from "@/platform/time/zones";
import { created, mustTransition, QUOTE, startTimer, type Effect, type Guard, type RecordRow } from "@/platform/transitions";
import { roleOf } from "./limits";
import { OPEN_QUOTE_STATUSES, QUOTE_LIMITS, QUOTE_SEND_ACTION, QUOTE_VALID_DAYS, VALIDITY_ELAPSED, withinLimit, type LimitLine } from "./rules";

// Guards and effects of the quote workflow (docs/state-machines.md#quote), and of the quote rows of the lead workflow
// (docs/state-machines.md#lead), PILOT-B4. The rows are in src/platform/transitions/definitions.ts. Sending the email
// with the PDF and the link follows in the next part of the story (#380).
//
// The lead, notices and tasks are loaded when an effect runs: their modules load the workflows, which load this file.
const leads = () => import("@/modules/crm/commands");
const notices = () => import("@/modules/notifications/notify");
const tasks = () => import("@/modules/tasks/commands");
const orders = () => import("@/modules/orders/commands");

/**
 * The lines of a quote as the limits see them: the list price of the service, and what the line charges. A line without
 * a list price is measured against its own quantity times unit price, so its discount still counts.
 */
export async function limitLinesOf(scope: Pick<CommandScope, "tx">, quoteId: string): Promise<LimitLine[]> {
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

/**
 * The order of locks between leads and quotes (review of #541): first the lead, then its quotes, in the order of their
 * ids. Every change of a quote locks its lead first, through QUOTE.lockFirst and quoteFor; a change of a lead that
 * withdraws its quotes holds the lead already. So an acceptance and a lost lead never wait for each other.
 * Cost: one read and one locked read.
 */
export async function lockLeadOfQuote(scope: Pick<CommandScope, "tx">, quoteId: string): Promise<void> {
  const rows = await scope.tx.$queryRaw<{ lead_id: string | null }[]>`select lead_id from quote where id = ${quoteId}::uuid`;
  const leadId = rows[0]?.lead_id;
  if (leadId) await scope.tx.$executeRaw`select 1 from lead where id = ${leadId}::uuid for update`;
}

/** The member who sends the event, or null for AI, the system and other actors. */
const memberOf = (scope: CommandScope) => (scope.actor.type === "member" ? scope.actor.id : null);

/**
 * The quote stays within the limits of its author and of the member who sends it: then it is sent without an approval.
 * Both count, so nobody sends a draft under the higher limit of someone else (review of #468).
 */
export const withinAuthorLimits: Guard = async ({ scope, record }) => {
  const lines = await limitLinesOf(scope, record.id);
  const total = BigInt(record.total as bigint);
  for (const role of [await roleOf(scope, record.created_by_type, record.created_by_id), await roleOf(scope, scope.actor.type, memberOf(scope))]) {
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

/**
 * Sending freezes the quote: it is sent now, and ends at the end of its last day in the time zone of its location. A
 * quote approved after its last day has ended expires at once (review of #468).
 */
export const freezeAndStartValidity: Effect = async ({ scope, record }) => {
  await scope.tx.quote.update({ where: { id: record.id }, data: { sentAt: scope.now, updatedAt: scope.now } });
  const lastDay = (record.valid_until as Date).toISOString().slice(0, 10);
  const end = endOfDayInZone(lastDay, await zoneOf(scope, record));
  if (end.getTime() <= scope.now.getTime()) {
    await mustTransition(scope, { workflow: QUOTE, id: record.id }, VALIDITY_ELAPSED);
    return;
  }
  await startTimer(scope, { workflow: QUOTE, id: record.id }, VALIDITY_ELAPSED, end);
};

/** The member who sent a quote for an approval, from its open request. */
async function senderOf(scope: CommandScope, quoteId: string): Promise<string | null> {
  const request = await scope.tx.approvalRequest.findFirst({ where: { subjectType: QUOTE.machine, subjectId: quoteId, action: QUOTE_SEND_ACTION, decision: null }, select: { requestedById: true } });
  return request?.requestedById ?? null;
}

/** Nobody decides on a quote they wrote or sent for an approval (review of #481). */
export const notTheAuthor: Guard = async ({ scope, record }) => {
  const me = memberOf(scope);
  if (me !== null && record.created_by_id !== me && (await senderOf(scope, record.id)) !== me) return null;
  return { code: "GUARD_FAILED", reason: "own_quote", message: "Nobody approves or rejects their own quote." };
};

/** Only a member whose own limit covers the quote approves it, and never its author. */
export const approverCovers: Guard = async (input) => {
  const own = await notTheAuthor(input);
  if (own) return own;
  const { scope, record } = input;
  const role = await roleOf(scope, "member", memberOf(scope));
  const fits = withinLimit(role ? QUOTE_LIMITS[role] : undefined, await limitLinesOf(scope, record.id), BigInt(record.total as bigint));
  return fits ? null : { code: "GUARD_FAILED", reason: "above_limit", message: "The quote is above your own limits." };
};

/** The open request of a quote gets its decision, the member who made it, and the comment. */
function decide(decision: "approved" | "rejected"): Effect {
  return async ({ scope, record, data }) => {
    await scope.tx.approvalRequest.updateMany({
      where: { subjectType: QUOTE.machine, subjectId: record.id, action: QUOTE_SEND_ACTION, decision: null },
      data: { decision, decidedBy: memberOf(scope), decidedAt: scope.now, comment: data.reason?.trim() || null, updatedAt: scope.now, version: { increment: 1 } },
    });
  };
}

/** Approving records the decision on the request. */
export const approveRequest = decide("approved");

/** Rejecting records the decision and its comment, which the author reads on the quote. */
export const rejectRequest = decide("rejected");

/**
 * A quote above the limits of its author asks for an approval, and the members who approve quotes are told. Who can
 * decide is worked out when the request is read.
 */
export const askForApproval: Effect = async ({ scope, record }) => {
  const requestId = newId();
  await scope.tx.approvalRequest.create({
    data: {
      id: requestId,
      tenantId: scope.tenantId,
      subjectType: QUOTE.machine,
      subjectId: record.id,
      action: QUOTE_SEND_ACTION,
      summary: `${String(record.number)} · ${String(record.total)} ${String(record.currency)}`,
      requestedByType: scope.actor.type,
      requestedById: memberOf(scope),
      createdAt: scope.now,
      updatedAt: scope.now,
    },
  });
  const number = String(record.number);
  await (await notices()).notify(scope.tx, scope, { topic: "approval_needed", subject: { type: QUOTE.machine, id: record.id, label: number }, cause: requestId, values: { number } });
};

/** A withdrawn quote needs no decision any more: its open request ends now. */
export const endOpenApproval: Effect = async ({ scope, record }) => {
  await scope.tx.approvalRequest.updateMany({
    where: { subjectType: QUOTE.machine, subjectId: record.id, action: QUOTE_SEND_ACTION, decision: null },
    data: { expiresAt: scope.now, updatedAt: scope.now, version: { increment: 1 } },
  });
};

/**
 * Revising a sent quote makes the next revision as a draft: the same number, customer, location and lines, valid for
 * the usual time from today (decided by team in owner's absence, #380), and naming the quote it replaces. Its
 * `link_version` is one above that of the sent quote, and it has no PDF until it is sent; the sent quote keeps its own,
 * so the checksum the customer may have accepted stays with it (PILOT-B4.3).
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
      linkVersion: sent.linkVersion + 1,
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

/**
 * Accepting a quote of a quoted lead wins the lead, which withdraws its other open quotes in the same transaction. The
 * order from the quote follows with acceptance (#417).
 */
export const leadAccepted: Effect = async ({ scope, record }) => {
  if (typeof record.lead_id !== "string") return;
  const lead = await scope.tx.lead.findUnique({ where: { id: record.lead_id }, select: { status: true, customerId: true } });
  // A won lead always has a customer: one without takes the customer of the accepted quote (review of #541, decided by
  // team in owner's absence on #417). Saving a quote of a lead sets it already, so this covers a lead changed since.
  if (lead && lead.customerId === null) await scope.tx.lead.update({ where: { id: record.lead_id }, data: { customerId: String(record.customer_id), updatedAt: scope.now } });
  if (lead?.status === "quoted") await (await leads()).mustSendLeadEvent(scope, record.lead_id, "quote_accepted", { values: { quoteId: record.id } });
};

/** The moment a sent quote ends: the end of its last day in the time zone of its location. */
async function validityEnd(scope: CommandScope, record: RecordRow): Promise<Date> {
  return endOfDayInZone((record.valid_until as Date).toISOString().slice(0, 10), await zoneOf(scope, record));
}

/**
 * A quote is accepted only before its end, even if its timer has not fired yet, such as from a page opened before
 * midnight of its last day (PILOT-B4, Done when 4).
 */
export const stillValid: Guard = async ({ scope, record }) =>
  scope.now.getTime() < (await validityEnd(scope, record)).getTime() ? null : { code: "GUARD_FAILED", reason: "quote_expired", message: "The quote has ended." };

/**
 * Accepting stores who agreed, when and how: the name and address of the customer on the portal, or the note of the
 * member who took the agreement by phone, whose id the history keeps (PILOT-B4).
 */
export const recordAcceptance: Effect = async ({ scope, record, data }) => {
  const values = data.values ?? {};
  await scope.tx.quote.update({
    where: { id: record.id },
    data: {
      acceptedAt: scope.now,
      acceptedName: typeof values.signedName === "string" ? values.signedName : null,
      acceptedNote: typeof values.note === "string" ? values.note : null,
      acceptedIp: typeof values.ip === "string" ? values.ip : null,
      updatedAt: scope.now,
    },
  });
};

/** The first opening of a sent quote by its link stores when the customer saw it (PILOT-B4, Done when 1). */
export const recordViewed: Effect = async ({ scope, record }) => {
  if (record.viewed_at !== null && record.viewed_at !== undefined) return;
  await scope.tx.quote.update({ where: { id: record.id }, data: { viewedAt: scope.now, updatedAt: scope.now } });
};

/** A declined quote keeps the reason that the customer gave, if any (PILOT-B4). */
export const recordDecline: Effect = async ({ scope, record, data }) => {
  const reason = data.values?.reason;
  await scope.tx.quote.update({ where: { id: record.id }, data: { declineReason: typeof reason === "string" ? reason : null, updatedAt: scope.now } });
};

/** The accepted quote becomes an order in `requested` that the office plans (PILOT-B4, Done when 5). */
export const acceptedOrder: Effect = async ({ scope, record }) => {
  await (await orders()).orderFromQuote(scope, record.id);
};

/** The author hears that the quote was answered, unless the author took the answer by phone themselves. */
export const tellAuthor: Effect = async ({ scope, record, to }) => {
  const author = record.created_by_type === "member" && typeof record.created_by_id === "string" ? record.created_by_id : null;
  if (!author || author === memberOf(scope)) return;
  const number = String(record.number);
  await (await notices()).notify(scope.tx, scope, { topic: "quote_answered", subject: { type: QUOTE.machine, id: record.id, label: number }, cause: `${record.id}:${to}`, values: { number }, to: [author] });
};

/** Sending a quote of a lead moves the lead to "quoted". */
export const leadQuoted: Effect = async ({ scope, record }) => {
  if (typeof record.lead_id === "string") await (await leads()).mustSendLeadEvent(scope, record.lead_id, "quote_sent", { values: { quoteId: record.id } });
};

/**
 * A quote of a lead that ends (declined, expired or withdrawn) sends quote_closed to its lead, if the lead is quoted and
 * no other quote of it is sent. So a quote can always end, also when its lead is already won or lost.
 */
export const closeForLead: Effect = async ({ scope, record }) => {
  if (typeof record.lead_id !== "string") return;
  const lead = await scope.tx.lead.findUnique({ where: { id: record.lead_id }, select: { status: true } });
  if (lead?.status !== "quoted") return;
  if ((await scope.tx.quote.count({ where: { leadId: record.lead_id, status: "sent", id: { not: record.id } } })) > 0) return;
  await (await leads()).mustSendLeadEvent(scope, record.lead_id, "quote_closed", { values: { quoteId: record.id } });
};

/** Lead row: quote_closed holds only once no quote of the lead is sent. */
export const noQuoteSent: Guard = async ({ scope, record }) =>
  (await scope.tx.quote.count({ where: { leadId: record.id, status: "sent" } })) === 0
    ? null
    : { code: "GUARD_FAILED", reason: "quote_open", message: "A quote of the lead is still sent." };

/** Lead row: when its last quote ends, the owner of the lead gets a task to follow it up. */
export const followUpTask: Effect = async ({ scope, record, data }) => {
  const quoteId = typeof data.values?.quoteId === "string" ? data.values.quoteId : null;
  const quote = quoteId ? await scope.tx.quote.findUnique({ where: { id: quoteId }, select: { number: true } }) : null;
  const name = String(record.contact_name ?? record.contact_email ?? record.contact_phone ?? "");
  await (await tasks()).makeSystemTask(scope, {
    cause: `quote_closed:${quoteId ?? record.id}`,
    title: { key: "tasks.system.quoteClosed", values: { name, number: quote?.number ?? "" } },
    subject: { type: "lead", id: record.id },
    assigneeId: typeof record.owner_membership_id === "string" ? record.owner_membership_id : null,
  });
};

/**
 * Lead rows that win or lose the lead: its quotes that are still open are withdrawn in the same transaction. They send
 * nothing to the lead, which has left "quoted" already. Accepting a quote withdraws the others the same way.
 */
export const withdrawOpenQuotes: Effect = async ({ scope, record }) => {
  // The lead is locked already; its quotes follow in the order of their ids, as every other change takes them.
  const open = await scope.tx.quote.findMany({ where: { leadId: record.id, status: { in: [...OPEN_QUOTE_STATUSES] } }, select: { id: true }, orderBy: { id: "asc" } });
  for (const quote of open) await mustTransition(scope, { workflow: QUOTE, id: quote.id }, "withdrawn", { reason: "lead_closed" });
};
