import { z } from "zod";
import { calculatePrice, priceLines, type LineInput } from "@/modules/catalog";
import { customersInRange, leadsInRange, mergedCustomerError, mustSendLeadEvent } from "@/modules/crm";
import { beyondLimit } from "@/modules/quotes/limits";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import { nextNumber } from "@/platform/commands/numbers";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { lockCurrency } from "@/platform/tenancy";
import { created, LEAD, SALES_ORDER, startTimer, transition } from "@/platform/transitions";
import { ordersInRange } from "./queries";
import { HOUR_MS } from "@/platform/time/units";
import { REQUEST_EXPIRED } from "./rules";
import { cancellationNow } from "./cancel";

// Commands of orders: MVP-B6 in docs/milestones/mvp/backend.md. Each returns the id of its order; the resolver reads it
// after the change.

/** An order that stays `requested` this long is cancelled by a timer. See "Values" in docs/milestones/README.md. */
export const UNCONFIRMED_ORDER_HOURS = 48;
/** Order numbers are SO-1, SO-2 and so on, per company. */
const ORDER_NUMBERS = { kind: "sales_order", prefix: "SO-" };
/** Statuses in which the lines of an order can change: until it is completed, and while it is on hold (PILOT-B6). */
const CHANGEABLE = new Set(["requested", "confirmed", "in_progress", "on_hold"]);
/** Why an order waits: the values of `sales_order.hold_reason`. */
const HOLD_REASONS = ["parts", "payment", "customer", "other"] as const;
/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const REASON_MAX = 2000;
/** Longest name of a job, as a name in "Texts" of docs/milestones/README.md#values. */
export const ORDER_NAME_MAX = 200;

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
  fulfilment: z.enum(["APPOINTMENT", "DELIVERY", "PICKUP", "PRODUCTION"]),
});
const orderInput = z.object({
  name: z.string().nullish(),
  customerId: id,
  addressId: id.nullish(),
  locationId: id,
  leadId: id.nullish(),
  lines: z.array(lineInput),
  requested: z.object({ from: z.date(), to: z.date() }).nullish(),
  custom: z.record(z.string(), z.unknown()).nullish(),
});
type OrderInput = z.infer<typeof orderInput>;

/** The name of the job as stored: trimmed, null when empty, undefined when the input leaves it out. */
function nameOf(input: OrderInput): string | null | undefined {
  if (input.name === undefined) return undefined;
  return input.name?.trim() || null;
}

const notFound = (what: string, field: string[] = ["id"]): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field });
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });

/**
 * The checks of an order input that do not depend on the order: the customer and its address, the location, the lead,
 * the fulfilment, and the requested time. Only services with visits exist in the MVP. The customer of an existing order
 * cannot change, so it is not checked again: an order of a customer archived since, or changed by a member who cannot
 * read customers, can still change (#126).
 */
async function checkInput(scope: CommandScope, input: OrderInput, customerFixed = false): Promise<{ errors: UserError[]; timeZone: string | null }> {
  const { tx } = scope;
  const errors: UserError[] = [];
  // Without the permission to read customers, or the one to change leads below, the id is unknown to the person: a
  // refusal of the field, not a failure of the whole request.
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
  const locations = scopeFilter(scope, "order.manage").locationIds;
  if (!location || (locations !== null && !locations.includes(location.id))) errors.push(invalid(["input", "locationId"], "The location does not exist."));
  input.lines.forEach((line, index) => {
    if (line.fulfilment !== "APPOINTMENT") errors.push(invalid(["input", "lines", String(index), "fulfilment"], "Only services with a visit exist in the MVP."));
  });
  if (input.requested && input.requested.to <= input.requested.from) errors.push(invalid(["input", "requested"], "The end is before the start."));
  if ((nameOf(input) ?? "").length > ORDER_NAME_MAX) errors.push(invalid(["input", "name"], `The name has more than ${ORDER_NAME_MAX} characters.`, "too_long"));
  return { errors, timeZone: location?.timeZone ?? null };
}

type Priced = Exclude<Awaited<ReturnType<typeof priceLines>>, UserError[]>;

async function writeLines(scope: CommandScope, orderId: string, priced: Priced, startAt: number) {
  await scope.tx.orderLine.createMany({
    data: priced.lines.map((line, index) => ({
      id: line.id,
      tenantId: scope.tenantId,
      orderId,
      position: startAt + index,
      catalogItemId: line.catalogItemId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxRate: line.taxRate,
      total: line.total,
      fulfilment: "appointment",
      createdAt: scope.now,
      updatedAt: scope.now,
    })),
  });
}

const totalsOf = (priced: Priced) => ({ subtotal: priced.totals.subtotal, discountTotal: priced.totals.discount, taxTotal: priced.totals.tax, total: priced.totals.total });

/**
 * Creates an order in `requested`, numbered SO-n. Each line copies the name, price and tax rate of its service. With a
 * lead, the lead gets the customer of the order and is won in the same transaction. A timer cancels the order if it is
 * not confirmed in 48 hours.
 */
export const createOrder = defineCommand({
  name: "order.create",
  permission: "order.manage",
  input: z.object({ input: orderInput }),
  async run(scope, { input }) {
    const { tx, tenantId, now } = scope;
    const { errors, timeZone } = await checkInput(scope, input);
    const lead = input.leadId && scope.can("lead.manage") ? await tx.lead.findFirst({ where: { AND: [{ id: input.leadId }, leadsInRange(scopeFilter(scope, "lead.manage"))] } }) : null;
    if (input.leadId && !lead) errors.push(invalid(["input", "leadId"], "The lead does not exist."));
    // A lead of another customer stays on that customer's timeline: the order does not take it over (#126, decided by
    // team in owner's absence). A won or closed lead cannot be won again.
    else if (lead && lead.customerId !== null && lead.customerId !== input.customerId) errors.push(invalid(["input", "leadId"], "The lead belongs to another customer.", "other_customer"));
    else if (lead && !LEAD.rows.some((row) => row.from === lead.status && row.event === "order_created")) errors.push(invalid(["input", "leadId"], "The lead is closed already.", "lead_closed"));
    // The lines of a new order get ids of the server: ids from the request could collide with each other or with lines
    // of other orders, which the database answers as an internal error.
    const lines = (input.lines as LineInput[]).map((line) => ({ ...line, id: null }));
    const priced = await priceLines(tx, tenantId, lines, { at: now, timeZone: timeZone ?? "UTC", prefix: ["input", "lines"] });
    if (Array.isArray(priced)) errors.push(...priced);
    if (errors.length > 0) return refused(...errors);
    const prices = priced as Priced;
    // The limits of quotes count for the lines of an order too (PILOT-B4).
    const limit = await beyondLimit(scope, prices.lines.map((line) => ({ ...line, changed: true })), prices.totals.total);
    if (limit) return refused(limit);

    await lockCurrency(tx, tenantId);
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    const orderId = newId();
    await tx.salesOrder.create({
      data: {
        id: orderId,
        tenantId,
        number: await nextNumber(scope, ORDER_NUMBERS),
        name: nameOf(input) ?? null,
        customerId: input.customerId,
        locationId: input.locationId,
        leadId: lead?.id ?? null,
        sourceId: lead?.sourceId ?? null,
        addressId: input.addressId ?? null,
        status: SALES_ORDER.initial,
        requestedFrom: input.requested?.from ?? null,
        requestedTo: input.requested?.to ?? null,
        ...totalsOf(prices),
        currency,
        custom: (input.custom ?? {}) as object,
        createdByType: scope.actor.type,
        createdById: scope.actor.type === "member" ? scope.actor.id : null,
        createdAt: now,
        updatedAt: now,
      },
    });
    await writeLines(scope, orderId, prices, 0);
    await created(scope, { workflow: SALES_ORDER, id: orderId });
    // Only a request of a customer expires (#237): an order a member enters waits until it is planned or cancelled.
    if (scope.actor.type !== "member") await startTimer(scope, { workflow: SALES_ORDER, id: orderId }, REQUEST_EXPIRED, new Date(now.getTime() + UNCONFIRMED_ORDER_HOURS * HOUR_MS));
    if (lead) {
      // The order wins the lead, which takes its customer. If the order is cancelled later, the lead stays won.
      await tx.lead.update({ where: { id: lead.id }, data: { customerId: input.customerId } });
      await mustSendLeadEvent(scope, lead.id, "order_created", { values: { orderId } });
    }
    return ok({ id: orderId });
  },
});

/**
 * The order of an accepted quote (PILOT-B4): `requested`, with the lines, prices and tax of the quote, as they were
 * accepted. It does not expire after 48 hours, because the customer has agreed; the office plans the visit. It is
 * called by the acceptance of the quote, in its transaction, so a quote accepted twice still has one order: the second
 * acceptance finds the quote accepted and is refused before it gets here.
 */
export async function orderFromQuote(scope: CommandScope, quoteId: string): Promise<string> {
  const { tx, tenantId, now } = scope;
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { lines: { orderBy: { position: "asc" } }, lead: { select: { sourceId: true } } } });
  const orderId = newId();
  await tx.salesOrder.create({
    data: {
      id: orderId,
      tenantId,
      number: await nextNumber(scope, ORDER_NUMBERS),
      customerId: quote.customerId,
      locationId: quote.locationId,
      leadId: quote.leadId,
      sourceId: quote.lead?.sourceId ?? null,
      addressId: quote.addressId,
      quoteId: quote.id,
      status: SALES_ORDER.initial,
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      taxTotal: quote.taxTotal,
      total: quote.total,
      currency: quote.currency,
      custom: {},
      createdByType: scope.actor.type,
      createdById: scope.actor.type === "member" ? scope.actor.id : null,
      createdAt: now,
      updatedAt: now,
    },
  });
  await tx.orderLine.createMany({
    data: quote.lines.map((line) => ({
      id: newId(),
      tenantId,
      orderId,
      position: line.position,
      catalogItemId: line.catalogItemId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxRate: line.taxRate,
      total: line.total,
      fulfilment: "appointment",
      createdAt: now,
      updatedAt: now,
    })),
  });
  await created(scope, { workflow: SALES_ORDER, id: orderId });
  return orderId;
}

/** The order of a change in the person's range, locked, with its version checked. */
async function orderFor(scope: CommandScope, orderId: string, seen: number | null | undefined, permission: string) {
  await scope.tx.$executeRaw`select 1 from sales_order where id = ${orderId}::uuid for update`;
  const order = await scope.tx.salesOrder.findFirst({ where: { AND: [{ id: orderId }, ordersInRange(scopeFilter(scope, permission))] } });
  if (!order) return { refusal: refused(notFound("order")) };
  if (seen != null && seen !== order.version) return { refusal: refusedWith({ id: order.id }, { code: "CONFLICT", reason: "version_old", message: "The order was changed in the meantime." }) };
  return { order };
}

type ExistingLine = { id: string; quantity: { toString(): string }; unitPrice: bigint; discount: bigint; invoiceLines: unknown[] };

/**
 * What cannot change on the lines of an order (#126, decided by team in owner's absence):
 * - a line on an invoice that is not void keeps its service, quantity, price and discount, and stays, so the order and
 *   the invoice agree; void the invoice first;
 * - after the company's currency changed, the order keeps its own currency: it takes no new line and no entered price,
 *   which would be in the new currency. Its other fields still change.
 */
function linesFixed(input: OrderInput["lines"], lines: { id?: string | null }[], existing: ExistingLine[], otherCurrency: boolean): UserError[] {
  const errors: UserError[] = [];
  const staying = new Set(lines.flatMap((line) => (line.id ? [line.id] : [])));
  if (existing.some((line) => line.invoiceLines.length > 0 && !staying.has(line.id))) {
    errors.push(invalid(["input", "lines"], "A line on an invoice cannot be removed or get another service. Void the invoice first.", "billed"));
  }
  input.forEach((line, index) => {
    const old = existing.find((entry) => entry.id === line.id && staying.has(entry.id));
    const field = ["input", "lines", String(index)];
    if (old && old.invoiceLines.length > 0) {
      const changed =
        Number(line.quantity) !== Number(old.quantity.toString()) ||
        (line.unitPrice != null && line.unitPrice.amount !== old.unitPrice) ||
        (line.discount?.amount ?? BigInt(0)) !== old.discount;
      if (changed) errors.push(invalid(field, "The line is on an invoice. Void the invoice first.", "billed"));
    }
    if (otherCurrency && (!old || line.unitPrice != null)) errors.push(invalid(field, "The company's currency changed since this order was made, so it takes no new prices.", "currency_changed"));
  });
  return errors;
}

/**
 * Changes an order until it is completed. The customer cannot change. Lines that stay keep their tax rate and, unless
 * a person enters another, their price; new lines copy those of the service. Lines left out are removed.
 */
export const updateOrder = defineCommand({
  name: "order.update",
  permission: "order.manage",
  input: z.object({ id, input: orderInput, version }),
  async run(scope, { id: orderId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const found = await orderFor(scope, orderId, seen, "order.manage");
    if (!found.order) return found.refusal!;
    const { order } = found;
    if (!CHANGEABLE.has(order.status)) return refusedWith({ id: orderId }, { code: "INVALID_TRANSITION", message: `A ${order.status} order cannot change.` });
    if (input.customerId !== order.customerId) return refusedWith({ id: orderId }, invalid(["input", "customerId"], "The customer of an order cannot change."));
    const { errors, timeZone } = await checkInput(scope, input, true);
    // A line named twice would count twice in the totals but be written once.
    const named = input.lines.flatMap((line) => (line.id ? [line.id] : []));
    if (new Set(named).size !== named.length) errors.push(invalid(["input", "lines"], "A line is named twice."));
    const existing = await tx.orderLine.findMany({ where: { orderId, removedAt: null }, include: { invoiceLines: { where: { invoice: { status: { not: "void" } } }, select: { id: true } } } });
    const kept = new Map(existing.map((line) => [line.id, line]));
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    // A line that stays keeps its rate; its price stays unless a person enters another. A line given another service
    // is a new line of that service: the old one is removed, as any line left out. The kept price is the stored amount
    // of the order's currency, never a price the person sent.
    const lines = input.lines.map((line) => {
      const old = line.id ? kept.get(line.id) : undefined;
      if (old && (line.catalogItemId ?? null) !== old.catalogItemId) return { ...line, id: null };
      return old ? { ...line, unitPrice: line.unitPrice ?? { amount: old.unitPrice, currency } } : { ...line, id: null };
    });
    errors.push(...linesFixed(input.lines, lines, existing, order.currency !== currency));
    const priced = await priceLines(tx, tenantId, lines as LineInput[], { at: now, timeZone: timeZone ?? "UTC", prefix: ["input", "lines"] });
    if (Array.isArray(priced)) errors.push(...priced);
    if (errors.length > 0) return refusedWith({ id: orderId }, ...errors);
    const prices = priced as Priced;
    for (const line of prices.lines) {
      const old = kept.get(line.id);
      if (old) line.taxRate = old.taxRate.toString();
    }
    // The totals follow the kept rates.
    const totals = calculatePrice(prices.lines);
    prices.lines.forEach((line, index) => (line.total = totals.lines[index].total));
    const repriced = { totals, lines: prices.lines };
    // A line is changed when it is new or its quantity, price or discount differ; a removed line changes the order too.
    const changedLine = (line: Priced["lines"][number]) => {
      const old = kept.get(line.id);
      return !old || Number(line.quantity) !== Number(old.quantity.toString()) || line.unitPrice !== old.unitPrice || line.discount !== old.discount;
    };
    const linesChanged = repriced.lines.some(changedLine) || existing.some((line) => !repriced.lines.some((entry) => entry.id === line.id));
    // The lines and prices of an order from a quote stay as accepted: only a person who approves quotes changes them.
    if (order.quoteId && linesChanged && !scope.can("quote.approve")) {
      return refusedWith({ id: orderId }, { code: "FORBIDDEN", reason: "from_quote", message: "The lines of an order from a quote change only with the right to approve quotes.", field: ["input", "lines"] });
    }
    const limit = await beyondLimit(scope, repriced.lines.map((line) => ({ ...line, changed: changedLine(line) })), totals.total, order.total);
    if (limit) return refusedWith({ id: orderId }, limit);

    const stay = new Set(prices.lines.map((line) => line.id));
    await tx.orderLine.updateMany({ where: { orderId, removedAt: null, id: { notIn: [...stay] } }, data: { removedAt: now, updatedAt: now } });
    const maxPosition = (await tx.orderLine.aggregate({ where: { orderId }, _max: { position: true } }))._max.position ?? -1;
    const fresh = repriced.lines.filter((line) => !kept.has(line.id));
    for (const line of repriced.lines.filter((entry) => kept.has(entry.id))) {
      await tx.orderLine.update({
        where: { id: line.id },
        data: { description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, discount: line.discount, total: line.total, updatedAt: now, version: { increment: 1 } },
      });
    }
    await writeLines(scope, orderId, { totals, lines: fresh }, maxPosition + 1);
    await tx.salesOrder.update({
      where: { id: orderId },
      data: {
        // Left out, the name stays, so callers from before the name do not clear it.
        ...(nameOf(input) !== undefined ? { name: nameOf(input) } : {}),
        addressId: input.addressId ?? null,
        locationId: input.locationId,
        requestedFrom: input.requested?.from ?? null,
        requestedTo: input.requested?.to ?? null,
        ...totalsOf(repriced),
        ...(input.custom ? { custom: input.custom as object } : {}),
        updatedAt: now,
        version: { increment: 1 },
      },
    });
    return ok({ id: orderId });
  },
});

/** A command that sends one order event, with a reason when the event has one. */
function orderEventCommand(name: string, permission: string, event: string, extra: z.ZodRawShape = {}, reasonRequired = false) {
  return defineCommand({
    name,
    permission,
    input: z.object({ id, version, ...extra }),
    async run(scope, input: Record<string, unknown> & { id: string; version?: number | null }) {
      const found = await orderFor(scope, input.id, input.version, permission);
      if (!found.order) return found.refusal!;
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (reasonRequired && !reason) return refusedWith({ id: input.id }, invalid(["reason"], "Enter the reason.", "required"));
      if (reason.length > REASON_MAX) return refusedWith({ id: input.id }, invalid(["reason"], "The reason is too long.", "too_long"));
      const result = await transition(scope, { workflow: SALES_ORDER, id: input.id }, event, { version: input.version, reason: reason || null });
      if (!result.ok) return refusedWith({ id: input.id }, ...result.errors);
      if (result.to === "cancelled" && reason) await scope.tx.salesOrder.update({ where: { id: input.id }, data: { cancelReason: reason } });
      if (result.to === "confirmed") await scope.tx.salesOrder.update({ where: { id: input.id }, data: { confirmedAt: scope.now } });
      return ok({ id: input.id });
    },
  });
}

/** Needs a held visit, which comes with MVP-B7: until then it answers `visit_missing`. */
export const confirmOrder = orderEventCommand("order.confirm", "order.manage", "confirmed");
export const declineOrder = orderEventCommand("order.decline", "order.manage", "declined", { reason: z.string() }, true);
/** Cancelling by the company needs a reason and order.cancel. Always free of charge in the MVP. */
export const cancelOrder = orderEventCommand("order.cancel", "order.cancel", "business_cancelled", { reason: z.string() }, true);
/**
 * The customer cancels, entered by a member of the office: the order is cancelled at once, whatever the rule for late
 * cancelling says (PILOT-B6). With chargeFee the fee of the rule is drafted on an invoice for the customer; it needs a
 * late cancellation and a fee in the rule, otherwise VALIDATION with `not_late` or `fee_missing`.
 */
export const customerCancelOrder = defineCommand({
  name: "order.customerCancel",
  permission: "order.manage",
  input: z.object({ id, version, reason: z.string().nullish(), chargeFee: z.boolean().nullish() }),
  async run(scope, input) {
    const found = await orderFor(scope, input.id, input.version, "order.manage");
    if (!found.order) return found.refusal!;
    const reason = input.reason?.trim() ?? "";
    if (reason.length > REASON_MAX) return refusedWith({ id: input.id }, invalid(["reason"], "The reason is too long.", "too_long"));
    if (input.chargeFee) {
      const { rule, late } = await cancellationNow(scope.tx, input.id, scope.now);
      if (!late) return refusedWith({ id: input.id }, invalid(["chargeFee"], "The cancellation is in time, so no fee is charged.", "not_late"));
      if (rule.fee <= 0) return refusedWith({ id: input.id }, invalid(["chargeFee"], "The rule for late cancelling has no fee.", "fee_missing"));
    }
    const values = { chargeFee: input.chargeFee === true };
    const result = await transition(scope, { workflow: SALES_ORDER, id: input.id }, "customer_cancelled", { version: input.version, reason: reason || null, values });
    if (!result.ok) return refusedWith({ id: input.id }, ...result.errors);
    if (result.to === "cancelled" && reason) await scope.tx.salesOrder.update({ where: { id: input.id }, data: { cancelReason: reason } });
    return ok({ id: input.id });
  },
});

/**
 * Puts an order on hold, with a reason and an optional comment (PILOT-B6). The open visits of the order are cancelled
 * and the office gets a task; while a visit runs, it is refused with `visit_running`. The reason is saved before the
 * transition, because the database allows `on_hold` only with a reason.
 */
export const holdOrder = defineCommand({
  name: "order.hold",
  permission: "order.manage",
  input: z.object({ id, version, reason: z.enum(HOLD_REASONS), comment: z.string().nullish() }),
  async run(scope, input) {
    const found = await orderFor(scope, input.id, input.version, "order.manage");
    if (!found.order) return found.refusal!;
    const comment = input.comment?.trim() ?? "";
    if (comment.length > REASON_MAX) return refusedWith({ id: input.id }, invalid(["comment"], "The comment is too long.", "too_long"));
    await scope.tx.salesOrder.update({ where: { id: input.id }, data: { holdReason: input.reason } });
    const result = await transition(scope, { workflow: SALES_ORDER, id: input.id }, "hold_placed", { version: input.version, reason: comment || input.reason });
    if (!result.ok) return refusedWith({ id: input.id }, ...result.errors);
    return ok({ id: input.id });
  },
});
/** Ends the hold: back to `confirmed`, or to `in_progress` if work has started. The order needs a new visit. */
export const releaseOrder = orderEventCommand("order.release", "order.manage", "hold_released");
/**
 * Opens a completed order again for more work, with a reason (PILOT-B6). It is `in_progress` and needs a new visit;
 * when that visit is finished, the order is completed, and lines added since go on a new draft invoice. A closed order
 * stays closed: further work is a new order.
 */
export const reworkOrder = orderEventCommand("order.rework", "order.manage", "rework_opened", { reason: z.string() }, true);
