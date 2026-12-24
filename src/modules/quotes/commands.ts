import { z } from "zod";
import { priceLines, type LineInput, type PricedLines } from "@/modules/catalog";
import { customersInRange, leadsInRange, mergedCustomerError, sendLeadEvent } from "@/modules/crm";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import { nextNumber } from "@/platform/commands/numbers";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { lockCurrency } from "@/platform/tenancy";
import { addDays, dateInZone, isCalendarDate } from "@/platform/time/zones";
import { created, QUOTE, transition } from "@/platform/transitions";
import { quotesInRange } from "./queries";
import { lockLeadOfQuote } from "./workflow";
import { QUOTABLE_LEAD_STATUSES, QUOTE_MESSAGE_MAX, QUOTE_NUMBERS, QUOTE_SEND_ACTION, QUOTE_VALID_DAYS } from "./rules";

// Commands of quotes: PILOT-B4 in docs/milestones/pilot/backend.md. Each returns the id of its quote; the resolver reads
// it after the change. Sending submits the quote: within the limits of the author it is sent, otherwise it waits for an
// approval (see the guards of QUOTE in src/platform/transitions/definitions.ts), which another member approves or rejects.
// A quote of a lead qualifies the lead when it is sent, and moves it to "quoted"; the lead rows do the rest.

const id = z.uuid();
const version = z.number().int().nullish();
const money = z.object({ amount: z.bigint(), currency: z.string() });
const lineInput = z.object({
  id: id.nullish(),
  catalogItemId: id.nullish(),
  description: z.string().nullish(),
  quantity: z.string(),
  unitPrice: money.nullish(),
  discount: money.nullish(),
});
const quoteInput = z.object({
  leadId: id.nullish(),
  customerId: id,
  locationId: id,
  addressId: id.nullish(),
  lines: z.array(lineInput),
  validUntil: z.string().nullish(),
  message: z.string().nullish(),
});
type QuoteInput = z.infer<typeof quoteInput>;

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound = (): UserError => ({ code: "NOT_FOUND", message: "No quote has this id.", field: ["id"] });

/** The quote of a change in the person's range, locked, with its version checked. */
async function quoteFor(scope: CommandScope, quoteId: string, seen: number | null | undefined, permission: string) {
  // The lead first, then the quote: the fixed order of locks (lockLeadOfQuote).
  await lockLeadOfQuote(scope, quoteId);
  await scope.tx.$executeRaw`select 1 from quote where id = ${quoteId}::uuid for update`;
  const quote = await scope.tx.quote.findFirst({ where: { AND: [{ id: quoteId }, quotesInRange(scopeFilter(scope, permission))] }, include: { location: { select: { timeZone: true } } } });
  if (!quote) return { refusal: refused(notFound()) };
  if (seen != null && seen !== quote.version) return { refusal: refusedWith({ id: quote.id }, { code: "CONFLICT", reason: "version_old", message: "The quote was changed in the meantime." }) };
  return { quote };
}

/** Today in the time zone of a location: the first day a quote can be valid until. */
const todayAt = (scope: CommandScope, timeZone: string) => dateInZone(scope.now, timeZone);

/**
 * The checked input of a quote: the customer and its address, the location, the date and the message, and the lines
 * priced as an order prices them (MVP-B6). The customer of an existing quote cannot change, so it is not checked again.
 */
async function checkInput(scope: CommandScope, input: QuoteInput, existingLineIds: readonly string[], customerFixed: boolean) {
  const { tx, tenantId, now } = scope;
  const errors: UserError[] = [];
  const customer =
    customerFixed ||
    (scope.can("customer.read") && (await tx.customer.count({ where: { AND: [{ id: input.customerId, archivedAt: null }, customersInRange(scopeFilter(scope, "customer.read"))] } })) > 0);
  const merged = customerFixed ? null : await mergedCustomerError(scope, input.customerId, ["input", "customerId"]);
  if (merged) errors.push(merged);
  else if (!customer) errors.push(invalid(["input", "customerId"], "The customer does not exist."));
  if (input.addressId && (await tx.customerAddress.count({ where: { id: input.addressId, customerId: input.customerId, archivedAt: null } })) === 0) {
    errors.push(invalid(["input", "addressId"], "The address is not one of the customer."));
  }
  const location = await tx.location.findFirst({ where: { id: input.locationId, archivedAt: null }, select: { id: true, timeZone: true } });
  const locations = scopeFilter(scope, "quote.manage").locationIds;
  if (!location || (locations !== null && !locations.includes(location.id))) errors.push(invalid(["input", "locationId"], "The location does not exist."));
  if (input.leadId) {
    const problem = await leadProblem(scope, input.leadId, input.customerId);
    if (problem) errors.push(invalid(["input", "leadId"], problem.message, problem.reason));
  }
  const timeZone = location?.timeZone ?? "UTC";
  const today = todayAt(scope, timeZone);
  const validUntil = input.validUntil ?? addDays(today, QUOTE_VALID_DAYS);
  if (!isCalendarDate(validUntil)) errors.push(invalid(["input", "validUntil"], "Enter a day of the calendar."));
  else if (validUntil < today) errors.push(invalid(["input", "validUntil"], "The quote must be valid until today or later.", "past"));
  const message = input.message?.trim() || null;
  if ((message ?? "").length > QUOTE_MESSAGE_MAX) errors.push(invalid(["input", "message"], `The message has more than ${QUOTE_MESSAGE_MAX} characters.`, "too_long"));
  // A line keeps its id only on the quote it belongs to, so an archived service of a draft stays; other ids are new.
  const lines = (input.lines as LineInput[]).map((line) => ({ ...line, id: line.id && existingLineIds.includes(line.id) ? line.id : null }));
  const priced = await priceLines(tx, tenantId, lines, { at: now, timeZone, prefix: ["input", "lines"] });
  if (Array.isArray(priced)) errors.push(...priced);
  if (errors.length > 0) return { errors };
  return { priced: priced as PricedLines, validUntil, message };
}

/**
 * Why a lead cannot have a quote for this customer, or null: it is not in the person's range, it is won, lost or
 * disqualified, or it belongs to another customer.
 */
async function leadProblem(scope: CommandScope, leadId: string, customerId: string): Promise<{ reason: string; message: string } | null> {
  const lead = scope.can("lead.read")
    ? await scope.tx.lead.findFirst({ where: { AND: [{ id: leadId }, leadsInRange(scopeFilter(scope, "lead.read"))] }, select: { status: true, customerId: true } })
    : null;
  if (!lead) return { reason: "invalid", message: "The lead does not exist." };
  if (!QUOTABLE_LEAD_STATUSES.includes(lead.status)) return { reason: "lead_closed", message: "The lead is closed." };
  if (lead.customerId && lead.customerId !== customerId) return { reason: "other_customer", message: "The lead belongs to another customer." };
  return null;
}

/**
 * Makes the lead of a quote ready for it, before the quote is sent: the lead gets the customer of the quote, and a new
 * or contacted lead is qualified, which needs a need and a contact (`need_missing`, `contact_missing`).
 */
async function readyLead(scope: CommandScope, leadId: string, customerId: string): Promise<UserError[] | null> {
  await scope.tx.$executeRaw`select 1 from lead where id = ${leadId}::uuid for update`;
  const lead = await scope.tx.lead.findUniqueOrThrow({ where: { id: leadId }, select: { status: true, customerId: true } });
  if (!QUOTABLE_LEAD_STATUSES.includes(lead.status)) return [{ code: "GUARD_FAILED", reason: "lead_closed", message: "The lead of the quote is closed." }];
  if (lead.customerId && lead.customerId !== customerId) return [{ code: "GUARD_FAILED", reason: "other_customer", message: "The lead belongs to another customer." }];
  if (!lead.customerId) await scope.tx.lead.update({ where: { id: leadId }, data: { customerId, updatedAt: scope.now, version: { increment: 1 } } });
  if (lead.status === "new" || lead.status === "contacted") return sendLeadEvent(scope, leadId, "qualified");
  return null;
}

/** Replaces the lines of a draft and sets its totals. */
async function writeLines(scope: CommandScope, quoteId: string, priced: PricedLines) {
  const { tx, tenantId, now } = scope;
  await tx.quoteLine.deleteMany({ where: { quoteId } });
  await tx.quoteLine.createMany({
    data: priced.lines.map((line, index) => ({
      id: line.id,
      tenantId,
      quoteId,
      position: index + 1,
      catalogItemId: line.catalogItemId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxRate: line.taxRate,
      total: line.total,
      createdAt: now,
      updatedAt: now,
    })),
  });
  return { subtotal: priced.totals.subtotal, discountTotal: priced.totals.discount, taxTotal: priced.totals.tax, total: priced.totals.total };
}

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * Saves a draft. Without an id it makes a new quote, numbered Q-n, revision 1. Only a draft changes; its customer stays
 * (decided by team in owner's absence, #380): a quote for another customer is a new quote.
 */
export const saveQuote = defineCommand({
  name: "quote.save",
  permission: "quote.manage",
  input: z.object({ id: id.nullish(), input: quoteInput, version }),
  async run(scope, { id: quoteId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    if (quoteId) {
      const found = await quoteFor(scope, quoteId, seen, "quote.manage");
      if (!found.quote) return found.refusal!;
      const { quote } = found;
      if (quote.status !== "draft") return refusedWith({ id: quoteId }, { code: "INVALID_TRANSITION", message: "Only a draft quote can change. Revise a sent quote." });
      if (input.customerId !== quote.customerId) return refusedWith({ id: quoteId }, invalid(["input", "customerId"], "The customer of a quote cannot change.", "fixed"));
      const existing = (await tx.quoteLine.findMany({ where: { quoteId }, select: { id: true } })).map((line) => line.id);
      const checked = await checkInput(scope, input, existing, true);
      if (checked.errors) return refusedWith({ id: quoteId }, ...checked.errors);
      const totals = await writeLines(scope, quoteId, checked.priced);
      await tx.quote.update({
        where: { id: quoteId },
        data: { ...totals, leadId: input.leadId ?? null, locationId: input.locationId, addressId: input.addressId ?? null, validUntil: dateOf(checked.validUntil), message: checked.message, version: { increment: 1 }, updatedAt: now },
      });
      return ok({ id: quoteId });
    }

    const checked = await checkInput(scope, input, [], false);
    if (checked.errors) return refused(...checked.errors);
    await lockCurrency(tx, tenantId);
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    const newQuoteId = newId();
    await tx.quote.create({
      data: {
        id: newQuoteId,
        tenantId,
        number: await nextNumber(scope, QUOTE_NUMBERS),
        leadId: input.leadId ?? null,
        customerId: input.customerId,
        locationId: input.locationId,
        addressId: input.addressId ?? null,
        status: QUOTE.initial,
        validUntil: dateOf(checked.validUntil),
        subtotal: BigInt(0),
        taxTotal: BigInt(0),
        total: BigInt(0),
        currency,
        message: checked.message,
        createdByType: scope.actor.type,
        createdById: scope.actor.type === "member" ? scope.actor.id : null,
        createdAt: now,
        updatedAt: now,
      },
    });
    const totals = await writeLines(scope, newQuoteId, checked.priced);
    await tx.quote.update({ where: { id: newQuoteId }, data: totals });
    await created(scope, { workflow: QUOTE, id: newQuoteId });
    return ok({ id: newQuoteId });
  },
});

/**
 * Sends a draft: within the limits of its author it is sent and its lines are frozen, otherwise it waits for an
 * approval. A quote whose last day has passed while it waited is refused; the author sets a new date first. The lead of
 * a quote is qualified first, so a lead without a need or a contact refuses the quote.
 */
export const submitQuote = defineCommand({
  name: "quote.submit",
  permission: "quote.manage",
  input: z.object({ id, version }),
  async run(scope, { id: quoteId, version: seen }) {
    const found = await quoteFor(scope, quoteId, seen, "quote.manage");
    if (!found.quote) return found.refusal!;
    const { quote } = found;
    if (quote.status === "draft" && quote.validUntil.toISOString().slice(0, 10) < todayAt(scope, quote.location.timeZone)) {
      return refusedWith({ id: quoteId }, invalid(["validUntil"], "The quote is no longer valid. Set a new last day first.", "past"));
    }
    if (quote.status === "draft" && quote.leadId) {
      const errors = await readyLead(scope, quote.leadId, quote.customerId);
      if (errors) return refusedWith({ id: quoteId }, ...errors);
    }
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "submitted", { version: seen });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    return ok({ id: quoteId });
  },
});

/**
 * Revises a sent quote: the sent one becomes superseded, and a new draft with the same number, the next revision and
 * the same lines takes its place. The customer's copy never changes.
 */
export const reviseQuote = defineCommand({
  name: "quote.revise",
  permission: "quote.manage",
  input: z.object({ id, version }),
  async run(scope, { id: quoteId, version: seen }) {
    const found = await quoteFor(scope, quoteId, seen, "quote.manage");
    if (!found.quote) return found.refusal!;
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "revised", { version: seen });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    const next = await scope.tx.quote.findFirstOrThrow({ where: { supersedesId: quoteId }, select: { id: true } });
    return ok({ id: next.id });
  },
});

/** Withdraws an open quote, with an optional reason that the history keeps. */
export const withdrawQuote = defineCommand({
  name: "quote.withdraw",
  permission: "quote.manage",
  input: z.object({ id, reason: z.string().nullish(), version }),
  async run(scope, { id: quoteId, reason, version: seen }) {
    const found = await quoteFor(scope, quoteId, seen, "quote.manage");
    if (!found.quote) return found.refusal!;
    const text = reason?.trim() || null;
    if ((text ?? "").length > QUOTE_MESSAGE_MAX) return refusedWith({ id: quoteId }, invalid(["reason"], `The reason has more than ${QUOTE_MESSAGE_MAX} characters.`, "too_long"));
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "withdrawn", { version: seen, reason: text });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    return ok({ id: quoteId });
  },
});

/** Approves a quote that waits: it is sent as if within the limits. Only a member whose own limit covers it, not its author. */
export const approveQuote = defineCommand({
  name: "quote.approve",
  permission: "quote.approve",
  input: z.object({ id, version }),
  async run(scope, { id: quoteId, version: seen }) {
    const found = await quoteFor(scope, quoteId, seen, "quote.approve");
    if (!found.quote) return found.refusal!;
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "approved", { version: seen });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    return ok({ id: quoteId });
  },
});

/** The longest note of an acceptance by phone. */
export const ACCEPT_NOTE_MAX = 2000;

/** What an ended quote answers when someone accepts or declines it (PILOT-B4): replaced, or simply ended. */
export const ENDED_REFUSALS: Readonly<Record<string, { reason: string; message: string }>> = {
  superseded: { reason: "quote_replaced", message: "A newer revision of the quote replaced it." },
  expired: { reason: "quote_expired", message: "The quote has ended." },
};

/**
 * Records an agreement that the customer gave outside the platform, such as by phone (PILOT-B4). It needs a note, and
 * the history keeps the member in place of the customer's name. The order is made as on the portal.
 */
export const acceptQuote = defineCommand({
  name: "quote.accept",
  permission: "quote.manage",
  input: z.object({ id, note: z.string(), version }),
  async run(scope, { id: quoteId, note, version: seen }) {
    const text = note.trim();
    if (!text) return refused(invalid(["note"], "Say how the customer agreed.", "required"));
    if (text.length > ACCEPT_NOTE_MAX) return refused(invalid(["note"], `The note has more than ${ACCEPT_NOTE_MAX} characters.`, "too_long"));
    const found = await quoteFor(scope, quoteId, seen, "quote.manage");
    if (!found.quote) return found.refusal!;
    const ended = ENDED_REFUSALS[found.quote.status];
    if (ended) return refusedWith({ id: quoteId }, { code: "GUARD_FAILED", ...ended });
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "accepted", { version: seen, values: { note: text } });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    return ok({ id: quoteId });
  },
});

/** Rejects a quote that waits: it returns to its author as a draft, with the comment, which is needed. */
export const rejectQuote = defineCommand({
  name: "quote.reject",
  permission: "quote.approve",
  input: z.object({ id, comment: z.string(), version }),
  async run(scope, { id: quoteId, comment, version: seen }) {
    const text = comment.trim();
    if (!text) return refused(invalid(["comment"], "Say what to change.", "required"));
    if (text.length > QUOTE_MESSAGE_MAX) return refused(invalid(["comment"], `The comment has more than ${QUOTE_MESSAGE_MAX} characters.`, "too_long"));
    const found = await quoteFor(scope, quoteId, seen, "quote.approve");
    if (!found.quote) return found.refusal!;
    const result = await transition(scope, { workflow: QUOTE, id: quoteId }, "rejected", { version: seen, reason: text });
    if (!result.ok) return refusedWith({ id: quoteId }, ...result.errors);
    return ok({ id: quoteId });
  },
});

/**
 * Decides an open request from the list of approvals: for a quote, the same as quoteApprove or quoteReject. The
 * version is that of the request. Returns the id of the request.
 */
export const decideApproval = defineCommand({
  name: "approval.decide",
  permission: "approval.decide",
  input: z.object({ id, decision: z.enum(["APPROVED", "REJECTED"]), comment: z.string().nullish(), version }),
  async run(scope, { id: requestId, decision, comment, version: seen }) {
    const notThere = (): UserError => ({ code: "NOT_FOUND", message: "No open request has this id.", field: ["id"] });
    await scope.tx.$executeRaw`select 1 from approval_request where id = ${requestId}::uuid for update`;
    const request = await scope.tx.approvalRequest.findUnique({ where: { id: requestId } });
    if (!request || request.subjectType !== QUOTE.machine || request.action !== QUOTE_SEND_ACTION) return refused(notThere());
    // A request is in the range of the person when its quote is (review of #481).
    const inRange = await scope.tx.quote.count({ where: { AND: [{ id: request.subjectId }, quotesInRange(scopeFilter(scope, "approval.decide"))] } });
    if (inRange === 0) return refused(notThere());
    if (seen != null && seen !== request.version) return refusedWith({ id: requestId }, { code: "CONFLICT", reason: "version_old", message: "The request was changed in the meantime." });
    if (request.decision !== null || (request.expiresAt && request.expiresAt <= scope.now)) {
      return refusedWith({ id: requestId }, { code: "INVALID_TRANSITION", message: "The request is already decided or has ended." });
    }
    if (!scope.can("quote.approve")) return refusedWith({ id: requestId }, { code: "FORBIDDEN", message: "You cannot approve quotes." });
    const text = comment?.trim() || null;
    if (decision === "REJECTED" && !text) return refusedWith({ id: requestId }, invalid(["comment"], "Say what to change.", "required"));
    if ((text ?? "").length > QUOTE_MESSAGE_MAX) return refusedWith({ id: requestId }, invalid(["comment"], `The comment has more than ${QUOTE_MESSAGE_MAX} characters.`, "too_long"));
    const found = await quoteFor(scope, request.subjectId, null, "quote.approve");
    if (!found.quote) return refused(notThere());
    const result = await transition(scope, { workflow: QUOTE, id: request.subjectId }, decision === "APPROVED" ? "approved" : "rejected", { reason: text });
    if (!result.ok) return refusedWith({ id: requestId }, ...result.errors);
    return ok({ id: requestId });
  },
});
