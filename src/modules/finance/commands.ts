import { z } from "zod";
import { rateOn } from "@/modules/catalog";
import { calculatePrice, grossOf, normalQuantity, quantityProblem } from "@/modules/catalog/pricing";
import { customersInRange, mergedCustomerError } from "@/modules/crm";
import { beyondLimit } from "@/modules/quotes/limits";
import { normalContactEmail } from "@/modules/crm/rules";
import { eventBus } from "@/platform/events";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { lockCurrency } from "@/platform/tenancy";
import { dateInZone, isCalendarDate } from "@/platform/time/zones";
import { created, INVOICE, mustTransition, PAYMENT, transition } from "@/platform/transitions";
import {
  allocate,
  createInvoice,
  creditedOf,
  DEPOSIT_BILLED,
  depositBilled,
  holdRefundMoney,
  issueCreditNote,
  settleRefund,
  numberInvoice,
  hasUnpaidInvoice,
  locationOfInvoice,
  ORDER_LINE_BILLING,
  orderBalance,
  refreshBalance,
  refreshDepositLines,
  unallocated,
  unbilledAmount,
  writeInvoiceLines,
  type InvoiceLineData,
} from "./billing";
import { t } from "@/ui/messages";
import { invoicesInRange, oldestLocationId, ordersInRange, paymentsInRange } from "./queries";
import { COUNTING_PAYMENT_STATUSES, DESCRIPTION_MAX, ISSUED_STATUSES, PROVIDER_METHODS, REASON_MAX, PAYABLE_STATUSES, REFUNDABLE_PAYMENT_STATUSES } from "./rules";
import { REFUND_REQUESTED } from "./refunds";
import { INVOICE_SEND_REQUESTED, mainEmail } from "./sending";

// Commands of invoices and payments: MVP-B8 in docs/milestones/mvp/backend.md. Each returns the id of its record; the
// resolver reads it after the change.

const id = z.uuid();
const version = z.number().int().nullish();
const money = z.object({ amount: z.bigint(), currency: z.string() });
const ZERO = BigInt(0);

const lineInput = z.object({
  id: id.nullish(),
  orderLineId: id.nullish(),
  catalogItemId: id.nullish(),
  description: z.string().nullish(),
  quantity: z.string(),
  unitPrice: money.nullish(),
  discount: money.nullish(),
});
const invoiceInput = z.object({
  customerId: id,
  orderId: id.nullish(),
  kind: z.enum(["DEPOSIT", "FINAL", "STANDALONE"]),
  lines: z.array(lineInput),
  dueAt: z.date().nullish(),
});
type LineInput = z.infer<typeof lineInput>;

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound = (what: string, field: string[] = ["id"]): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field });

/** The checked lines of an invoice, or the errors. Lines of the order copy it; services take their price; free text needs one. */
async function invoiceLines(scope: CommandScope, orderId: string | null, invoiceId: string | null, lines: LineInput[], currency: string) {
  const { tx, tenantId, now } = scope;
  const errors: UserError[] = [];
  const at = (index: number, field: string) => ["input", "lines", String(index), field];
  if (lines.length === 0) errors.push(invalid(["input", "lines"], "Add at least one line.", "required"));
  const orderLineIds = lines.flatMap((line) => (line.orderLineId ? [line.orderLineId] : []));
  const orderLines = new Map(
    (await tx.orderLine.findMany({ where: { id: { in: orderLineIds }, removedAt: null }, include: { invoiceLines: { include: { invoice: true } } } })).map((line) => [
      line.id,
      line,
    ]),
  );
  const items = new Map(
    (
      await tx.catalogItem.findMany({
        where: { id: { in: lines.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : [])) } },
        include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } },
      })
    ).map((item) => [item.id, item]),
  );
  const timeZone = (await locationOfInvoice(tx, orderId)).timeZone;
  const today = dateInZone(now, timeZone);
  const result: InvoiceLineData[] = [];
  // Whether each line differs from what its order agreed: such a line is checked against the limits of the person.
  const changed: boolean[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const quantityIssue = quantityProblem(line.quantity);
    if (quantityIssue) errors.push(invalid(at(index, "quantity"), "The quantity must be above zero, with up to four decimals.", quantityIssue));
    for (const [field, value] of [
      ["unitPrice", line.unitPrice],
      ["discount", line.discount],
    ] as const) {
      if (value && value.currency !== currency) errors.push(invalid(at(index, field), "The amount must be in the currency of the company.", "wrong_currency"));
      if (value && value.amount < ZERO) errors.push(invalid(at(index, field), "The amount cannot be negative."));
    }
    let base: (Omit<InvoiceLineData, "quantity" | "unitPrice" | "discount"> & { unitPrice: bigint | null; discount: bigint }) | null = null;
    if (line.orderLineId) {
      const orderLine = orderLines.get(line.orderLineId);
      if (!orderLine || orderLine.orderId !== orderId || seen.has(orderLine.id)) {
        errors.push(invalid(at(index, "orderLineId"), "The line is not one of the order of this invoice."));
        continue;
      }
      seen.add(orderLine.id);
      // A line is billed as a whole while it is on an invoice that is not void, drafts included.
      if (orderLine.invoiceLines.some((entry) => entry.invoice.status !== "void" && entry.invoiceId !== invoiceId)) {
        errors.push(invalid(at(index, "orderLineId"), "The line is already on another invoice.", "taken"));
        continue;
      }
      base = {
        orderLineId: orderLine.id,
        catalogItemId: orderLine.catalogItemId,
        description: orderLine.description,
        unitPrice: orderLine.unitPrice,
        discount: orderLine.discount,
        taxRate: orderLine.taxRate.toString(),
      };
    } else if (line.catalogItemId) {
      const item = items.get(line.catalogItemId);
      if (!item || item.kind !== "service") {
        errors.push(invalid(at(index, "catalogItemId"), "Choose a service."));
        continue;
      }
      base = {
        orderLineId: null,
        catalogItemId: item.id,
        description: item.name,
        unitPrice: item.prices[0]?.amount ?? null,
        discount: ZERO,
        taxRate: await rateOn(tx, tenantId, today, item.taxCategory),
      };
    } else {
      // Free text gets the tax rate of the company.
      base = { orderLineId: null, catalogItemId: null, description: "", unitPrice: null, discount: ZERO, taxRate: await rateOn(tx, tenantId, today) };
    }
    const description = line.description?.trim() || base.description;
    if (!description) errors.push(invalid(at(index, "description"), "Enter what the line is for.", "required"));
    if (description.length > DESCRIPTION_MAX) errors.push(invalid(at(index, "description"), "The description is too long.", "too_long"));
    const unitPrice = line.unitPrice?.amount ?? base.unitPrice;
    if (unitPrice === null) errors.push(invalid(at(index, "unitPrice"), "Enter a price.", "required"));
    const discount = line.discount?.amount ?? base.discount;
    if (!quantityIssue && unitPrice !== null && unitPrice >= ZERO && discount > grossOf(line.quantity, unitPrice)) {
      errors.push(invalid(at(index, "discount"), "The discount is more than the price of the line.", "too_high"));
    }
    if (!quantityIssue && unitPrice !== null) {
      const quantity = normalQuantity(line.quantity);
      const orderLine = line.orderLineId ? orderLines.get(line.orderLineId) : undefined;
      result.push({ ...base, description, quantity, unitPrice, discount });
      changed.push(!orderLine || Number(quantity) !== Number(orderLine.quantity.toString()) || unitPrice !== orderLine.unitPrice || discount !== orderLine.discount);
    }
  }
  if (errors.length > 0) return { errors };
  // The limits of quotes count for the lines of an invoice too (PILOT-B4).
  const total = calculatePrice(result).total;
  // The total counts only when it rises above what was agreed: the order's total, which its own author was allowed to
  // give, or the invoice's earlier total (review of #508).
  const agreed = [
    orderId ? (await tx.salesOrder.findUnique({ where: { id: orderId }, select: { total: true } }))?.total : undefined,
    invoiceId ? (await tx.invoice.findUnique({ where: { id: invoiceId }, select: { total: true } }))?.total : undefined,
  ].filter((value): value is bigint => value !== undefined && value !== null);
  const before = agreed.length > 0 ? agreed.reduce((high, value) => (value > high ? value : high)) : null;
  const limit = await beyondLimit(scope, result.map((line, index) => ({ ...line, changed: changed[index] })), total, before);
  return limit ? { errors: [limit] } : { lines: result };
}

/** The invoice of a change in the person's range, locked, with its version checked. */
export async function invoiceFor(scope: CommandScope, invoiceId: string, seen: number | null | undefined, permission: string) {
  await scope.tx.$executeRaw`select 1 from invoice where id = ${invoiceId}::uuid for update`;
  const invoice = await scope.tx.invoice.findFirst({ where: { AND: [{ id: invoiceId }, invoicesInRange(scopeFilter(scope, permission), await oldestLocationId(scope.tx))] } });
  if (!invoice) return { refusal: refused(notFound("invoice")) };
  if (seen != null && seen !== invoice.version)
    return { refusal: refusedWith({ id: invoice.id }, { code: "CONFLICT", reason: "version_old", message: "The invoice was changed in the meantime." }) };
  return { invoice };
}

/**
 * The one line of a deposit invoice (PILOT-B5): an amount above zero without tax, discount or order line, so that the
 * deposits of the order stay below its total. The whole tax is on the final invoice.
 */
async function depositLine(scope: CommandScope, orderId: string, invoiceId: string | null, lines: LineInput[], currency: string) {
  const at = (field: string) => ["input", "lines", "0", field];
  if (lines.length !== 1) return { errors: [invalid(["input", "lines"], "A deposit invoice has one line.")] };
  const [line] = lines;
  const errors: UserError[] = [];
  if (line.orderLineId || line.catalogItemId) errors.push(invalid(at(line.orderLineId ? "orderLineId" : "catalogItemId"), "A deposit is an amount, not a line of the order."));
  if (quantityProblem(line.quantity) || normalQuantity(line.quantity) !== "1") errors.push(invalid(at("quantity"), "A deposit has the quantity 1."));
  if (line.discount && line.discount.amount !== ZERO) errors.push(invalid(at("discount"), "A deposit has no discount."));
  const price = line.unitPrice;
  if (!price) errors.push(invalid(at("unitPrice"), "Enter the amount of the deposit.", "required"));
  else if (price.currency !== currency) errors.push(invalid(at("unitPrice"), "The amount must be in the currency of the company.", "wrong_currency"));
  else if (price.amount <= ZERO) errors.push(invalid(at("unitPrice"), "The amount must be above zero.", "not_positive"));
  const description = line.description?.trim() || t("invoices.depositDescription");
  if (description.length > DESCRIPTION_MAX) errors.push(invalid(at("description"), "The description is too long.", "too_long"));
  if (errors.length > 0 || !price) return { errors };
  // The order is locked, so two deposits saved at once see each other (review of #659).
  await scope.tx.$executeRaw`select 1 from sales_order where id = ${orderId}::uuid for update`;
  const order = await scope.tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { total: true } });
  const others = await scope.tx.invoice.aggregate({ where: { orderId, kind: "deposit", status: { not: "void" }, ...(invoiceId ? { id: { not: invoiceId } } : {}) }, _sum: { total: true } });
  if ((others._sum.total ?? ZERO) + price.amount >= order.total)
    return { errors: [{ code: "GUARD_FAILED", reason: "amount_too_high", message: "The deposits must stay below the total of the order.", field: at("unitPrice") } satisfies UserError] };
  const lineData: InvoiceLineData = { orderLineId: null, catalogItemId: null, description, quantity: "1", unitPrice: price.amount, discount: ZERO, taxRate: "0" };
  return { lines: [lineData] };
}

/** Statuses of an order that a deposit can be asked for: from the request until the work is done. */
const DEPOSIT_ORDER_STATUSES = new Set(["requested", "confirmed", "in_progress", "on_hold"]);

/** Statuses of an order that a draft by hand can bill. A closed order has nothing left to bill. */
const INVOICEABLE_ORDER_STATUSES = new Set(["confirmed", "in_progress", "on_hold", "completed"]);

/** A due date must lie ahead, for a new invoice and when a draft gets another one. */
const pastDueDate = () => invalid(["input", "dueAt"], "The due date must be in the future.");

/**
 * Saves a draft. Without an id it makes a new one by hand: for an order, such as after a void invoice, or for a customer
 * alone. The customer, order and kind of a draft stay. An issued invoice cannot change.
 */

export const saveInvoice = defineCommand({
  name: "invoice.save",
  permission: "invoice.manage",
  input: z.object({ id: id.nullish(), input: invoiceInput, version }),
  async run(scope, { id: invoiceId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    await lockCurrency(tx, tenantId);
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    const kind = input.kind.toLowerCase();
    if (invoiceId) {
      const found = await invoiceFor(scope, invoiceId, seen, "invoice.manage");
      if (!found.invoice) return found.refusal!;
      const { invoice } = found;
      if (invoice.status !== "draft") return refusedWith({ id: invoiceId }, { code: "INVALID_TRANSITION", message: "Only a draft invoice can change." });
      if (input.customerId !== invoice.customerId || (input.orderId ?? null) !== invoice.orderId || kind !== invoice.kind) {
        return refusedWith({ id: invoiceId }, invalid(["input"], "The customer, order and kind of an invoice cannot change."));
      }
      // Only a new date must lie ahead: one that passed while the draft waited stays, so its lines can still change.
      const dueChanged = (input.dueAt?.getTime() ?? null) !== (invoice.dueAt?.getTime() ?? null);
      if (dueChanged && input.dueAt && input.dueAt <= now) return refusedWith({ id: invoiceId }, pastDueDate());
      const checked =
        invoice.kind === "deposit" ? await depositLine(scope, invoice.orderId!, invoiceId, input.lines, currency) : await invoiceLines(scope, invoice.orderId, invoiceId, input.lines, currency);
      if (checked.errors) return refusedWith({ id: invoiceId }, ...checked.errors);
      await writeInvoiceLines(scope, invoiceId, checked.lines);
      await tx.invoice.update({ where: { id: invoiceId }, data: { dueAt: input.dueAt ?? null, version: { increment: 1 }, updatedAt: now } });
      return ok({ id: invoiceId });
    }

    const errors: UserError[] = [];
    const customer = await tx.customer.findFirst({ where: { AND: [{ id: input.customerId }, customersInRange(scopeFilter(scope, "customer.read"))] } });
    const merged = customer && (await mergedCustomerError(scope, input.customerId, ["input", "customerId"]));
    if (merged) errors.push(merged);
    else if (!customer) errors.push(invalid(["input", "customerId"], "The customer does not exist."));
    if (kind === "deposit" && !input.orderId) errors.push(invalid(["input", "orderId"], "A deposit is asked for an order.", "required"));
    if (kind === "final" && !input.orderId) errors.push(invalid(["input", "orderId"], "A final invoice needs its order.", "required"));
    if (kind === "standalone" && input.orderId) errors.push(invalid(["input", "orderId"], "An invoice for a customer alone has no order."));
    if (input.orderId) {
      // An order outside the person's range is answered as unknown.
      const orders = scope.can("order.read") ? ordersInRange(scopeFilter(scope, "order.read")) : { id: { in: [] as string[] } };
      const order = await tx.salesOrder.findFirst({ where: { AND: [{ id: input.orderId }, orders] } });
      if (!order || order.customerId !== input.customerId || order.status === "cancelled") errors.push(invalid(["input", "orderId"], "The order is not one of this customer."));
      // A deposit is asked for from the request on, until the work is done, and not after the final invoice (PILOT-B5).
      else if (kind === "deposit") {
        const finalIssued = await tx.invoice.count({ where: { orderId: order.id, kind: "final", status: { in: ISSUED_STATUSES } } });
        if (!DEPOSIT_ORDER_STATUSES.has(order.status) || finalIssued > 0)
          errors.push(invalid(["input", "orderId"], "A deposit can be asked for only before the work is done and the final invoice is issued."));
      }
      // An order is billed from its confirmation on, also before its visit is finished (#235). A request is not agreed yet.
      else if (!INVOICEABLE_ORDER_STATUSES.has(order.status)) errors.push(invalid(["input", "orderId"], "The order cannot be billed in its status: it is not confirmed yet, or it is closed."));
    }
    if (input.dueAt && input.dueAt <= now) errors.push(pastDueDate());
    if (errors.length > 0) return refused(...errors);
    const checked = kind === "deposit" ? await depositLine(scope, input.orderId!, null, input.lines, currency) : await invoiceLines(scope, input.orderId ?? null, null, input.lines, currency);
    if (checked.errors) return refused(...checked.errors);
    return ok({ id: await createInvoice(scope, { customerId: input.customerId, orderId: input.orderId ?? null, kind, dueAt: input.dueAt ?? null }, checked.lines) });
  },
});

/** A command that sends one invoice event, with a reason when the event has one. */
function invoiceEventCommand(name: string, permission: string, event: string, extra: z.ZodRawShape = {}) {
  return defineCommand({
    name,
    permission,
    input: z.object({ id, version, ...extra }),
    async run(scope, input: Record<string, unknown> & { id: string; version?: number | null }) {
      const found = await invoiceFor(scope, input.id, input.version, permission);
      if (!found.invoice) return found.refusal!;
      const reason = typeof input.reason === "string" ? input.reason.trim() : null;
      if (reason && reason.length > REASON_MAX) return refusedWith({ id: input.id }, invalid(["reason"], "The reason is too long.", "too_long"));
      // An issued invoice has a number, so the number comes first.
      if (event === "issued" && found.invoice.status === "draft") {
        // The deposits as they are now: one may have been issued or credited since the draft was made (PILOT-B5).
        if (found.invoice.kind === "final") await refreshDepositLines(scope, input.id);
        await numberInvoice(scope, input.id);
      }
      const result = await transition(scope, { workflow: INVOICE, id: input.id }, event, { version: input.version, reason });
      if (!result.ok) return refusedWith({ id: input.id }, ...result.errors);
      if (event === "voided") await scope.tx.invoice.update({ where: { id: input.id }, data: { voidReason: reason } });
      return ok({ id: input.id });
    },
  });
}

/** Issues a draft: number, due date, and the money already taken for its order. Then it cannot change. */
export const issueInvoice = invoiceEventCommand("invoice.issue", "invoice.issue", "issued");
/** Throws a draft away. Its order lines are open again. */
export const discardInvoice = invoiceEventCommand("invoice.discard", "invoice.manage", "discarded");
/** Voids an issued invoice without payments. The number stays used. */
export const voidInvoice = invoiceEventCommand("invoice.void", "invoice.void", "voided", { reason: z.string() });
/** Ends an invoice that will not be paid (PILOT-B5). A later payment is still accepted. */
export const writeOffInvoice = invoiceEventCommand("invoice.writeOff", "invoice.void", "written_off", { reason: z.string() });

/** A reason of a refund or a credit note: needed, and not too long. */
function reasonProblem(reason: string): UserError | null {
  if (!reason.trim()) return invalid(["reason"], "Enter a reason.", "required");
  if (reason.trim().length > REASON_MAX) return invalid(["reason"], "The reason is too long.", "too_long");
  return null;
}

/** An amount of money of a refund or a credit note: above zero, in the currency of the record. */
function amountProblem(amount: { amount: bigint; currency: string }, currency: string): UserError | null {
  if (amount.currency !== currency) return invalid(["amount"], "The amount must be in the currency of the company.", "wrong_currency");
  if (amount.amount <= ZERO) return invalid(["amount"], "The amount must be above zero.", "not_positive");
  return null;
}

/**
 * Lowers what is owed on an issued invoice, with a reason (PILOT-B5). It cannot be more than the total minus earlier
 * credit notes. On a paid invoice the money above what is still owed becomes credit of the customer.
 */
export const issueCreditNoteCommand = defineCommand({
  name: "creditNote.issue",
  permission: "invoice.void",
  input: z.object({ invoiceId: id, amount: money, reason: z.string() }),
  async run(scope, { invoiceId, amount, reason }) {
    const found = await invoiceFor(scope, invoiceId, null, "invoice.void");
    if (!found.invoice) return refused(notFound("invoice", ["invoiceId"]));
    const { invoice } = found;
    if (!ISSUED_STATUSES.includes(invoice.status)) return refused({ code: "INVALID_TRANSITION", message: "Only an issued invoice gets a credit note." });
    const errors = [amountProblem(amount, invoice.currency), reasonProblem(reason)].filter((error): error is UserError => error !== null);
    if (errors.length > 0) return refused(...errors);
    // Refunds that wait to make a credit note count, so the credit notes never pass the total.
    if (await depositBilled(scope.tx, invoiceId)) return refused(DEPOSIT_BILLED);
    const credited = await creditedOf(scope.tx, invoiceId);
    if (amount.amount > invoice.total - credited) return refused(invalid(["amount"], "More than is left of the total after earlier credit notes.", "more_than_left"));
    return ok({ id: await issueCreditNote(scope, invoiceId, amount.amount, reason.trim()) });
  },
});

/**
 * Gives back a part or all of a payment, never more than is left of it (PILOT-B5). Credit of the customer goes back
 * first, without an invoice; the rest comes from `invoiceId`, or from the one invoice of the payment. With `creditNote`
 * a credit note of that rest is made when it settles, so the invoice stays paid; without one the customer owes it again.
 * Cash, check and bank refunds are only recorded, and settle at once. A card refund goes to the payment provider through
 * the worker, and settles when the provider confirms it. The payment row is locked, so two refunds at the same time
 * never give back more than was taken.
 */
export const refundPayment = defineCommand({
  name: "payment.refund",
  permission: "payment.refund",
  input: z.object({ id, amount: money, reason: z.string(), creditNote: z.boolean(), invoiceId: id.nullish(), version }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const paymentId = input.id;
    await tx.$executeRaw`select 1 from payment where id = ${paymentId}::uuid for no key update`;
    const payment = await tx.payment.findFirst({ where: { AND: [{ id: paymentId }, paymentsInRange(scopeFilter(scope, "payment.refund"), await oldestLocationId(tx))] } });
    if (!payment) return refused(notFound("payment"));
    const current = { id: paymentId };
    if (input.version != null && input.version !== payment.version)
      return refusedWith(current, { code: "CONFLICT", reason: "version_old", message: "The payment was changed in the meantime." });
    if (!REFUNDABLE_PAYMENT_STATUSES.includes(payment.status))
      return refusedWith(current, { code: "GUARD_FAILED", reason: "not_refundable", message: "Only a received payment can be refunded." });
    const errors = [amountProblem(input.amount, payment.currency), reasonProblem(input.reason)].filter((error): error is UserError => error !== null);
    if (errors.length > 0) return refusedWith(current, ...errors);
    const amount = input.amount.amount;
    const refunds = await tx.refund.findMany({ where: { paymentId, failedAt: null } });
    const given = refunds.reduce((sum, refund) => sum + refund.amount, ZERO);
    if (amount > payment.capturedAmount - given) return refusedWith(current, invalid(["amount"], "More than is left of the payment.", "more_than_left"));

    // What of the payment is on each invoice. A refund from an invoice took its money off when it was made, also while it
    // waits for the provider (holdRefundMoney).
    const allocations = await tx.paymentAllocation.findMany({ where: { paymentId, reversedAt: null } });
    const onInvoice = new Map<string, bigint>();
    for (const allocation of allocations) onInvoice.set(allocation.invoiceId, (onInvoice.get(allocation.invoiceId) ?? ZERO) + allocation.amount);
    const credit = (await unallocated(tx, [payment])).get(payment.id)!;
    const fromCredit = amount < credit ? amount : credit;
    const rest = amount - fromCredit;
    const named = input.invoiceId?.toLowerCase() ?? null;
    if (named && !onInvoice.has(named)) return refusedWith(current, invalid(["invoiceId"], "The payment is not on this invoice."));
    let invoiceId: string | null = null;
    if (rest > ZERO) {
      const invoices = [...onInvoice.entries()].filter(([, left]) => left > ZERO).map(([key]) => key);
      invoiceId = named ?? (invoices.length === 1 ? invoices[0] : null);
      if (!invoiceId)
        return refusedWith(current, invalid(["invoiceId"], "The payment is on several invoices. Choose the invoice that the money comes from.", "invoice_required"));
      if (rest > (onInvoice.get(invoiceId) ?? ZERO)) return refusedWith(current, invalid(["amount"], "More than this payment has on the invoice.", "more_than_left"));
      if (input.creditNote) {
        // The payment is locked; the invoice comes second, as below.
        await tx.$executeRaw`select 1 from invoice where id = ${invoiceId}::uuid for update`;
        if (await depositBilled(tx, invoiceId)) return refusedWith(current, DEPOSIT_BILLED);
      }
    }

    const reason = input.reason.trim();
    const parts = [
      { amount: fromCredit, invoiceId: null as string | null, creditNoteWanted: false },
      { amount: rest, invoiceId, creditNoteWanted: input.creditNote },
    ].filter((part) => part.amount > ZERO);
    const throughProvider = PROVIDER_METHODS.includes(payment.method);
    for (const part of parts) {
      const refundId = newId();
      await tx.refund.create({
        data: { id: refundId, tenantId, paymentId, ...part, currency: payment.currency, reason, idempotencyKey: refundId, createdAt: now, updatedAt: now },
      });
      if (part.invoiceId) {
        // The payment is locked; the invoice comes second, in the same order as everywhere else.
        await tx.$executeRaw`select 1 from invoice where id = ${part.invoiceId}::uuid for update`;
        await holdRefundMoney(scope, refundId);
      }
      if (throughProvider) await eventBus().publish(tx, { id: newId(), type: REFUND_REQUESTED, tenantId, occurredAt: now, entity: { type: "refund", id: refundId }, data: {} });
      else await settleRefund(scope, refundId);
    }
    await tx.payment.update({ where: { id: paymentId }, data: { version: { increment: 1 }, updatedAt: now } });
    return ok({ id: paymentId });
  },
});

/**
 * Sends the PDF of an issued invoice again, to the given address or to the main email of the customer. It is the same
 * PDF; the worker sends it.
 */
export const sendInvoiceAgain = defineCommand({
  name: "invoice.send",
  permission: "invoice.issue",
  input: z.object({ id, email: z.string().nullish(), version }),
  async run(scope, { id: invoiceId, email, version: seen }) {
    const found = await invoiceFor(scope, invoiceId, seen, "invoice.issue");
    if (!found.invoice) return found.refusal!;
    const { invoice } = found;
    if (!ISSUED_STATUSES.includes(invoice.status)) return refusedWith({ id: invoiceId }, { code: "INVALID_TRANSITION", message: "Only an issued invoice can be sent." });
    const given = email?.trim() ? normalContactEmail(email) : null;
    if (email?.trim() && !given) return refusedWith({ id: invoiceId }, invalid(["email"], "The email is not valid."));
    const to = given ?? (await mainEmail(scope.tx, invoice.customerId));
    if (!to) return refusedWith({ id: invoiceId }, { code: "GUARD_FAILED", reason: "email_missing", message: "No address is given and the customer has none.", field: ["email"] });
    await eventBus().publish(scope.tx, { id: newId(), type: INVOICE_SEND_REQUESTED, tenantId: scope.tenantId, occurredAt: scope.now, entity: { type: "invoice", id: invoiceId }, data: { recipient: to } });
    return ok({ id: invoiceId });
  },
});

/** True for a date of the calendar in the form YYYY-MM-DD: 2026-02-30 is false. */

const paymentInput = z.object({
  customerId: id,
  // OfflinePaymentMethod: a card or wallet payment comes only from the payment provider, never by hand.
  method: z.enum(["CASH", "CHECK", "BANK"]),
  amount: money,
  allocations: z.array(z.object({ invoiceId: id, amount: money })),
  orderId: id.nullish(),
  receivedOn: z.string().nullish(),
  note: z.string().nullish(),
});

/**
 * Records money that came by cash, check or bank transfer. It is `succeeded` at once. It goes on invoices, which add up
 * to the payment, or, before the invoice of an order is issued, it is kept for that order. No invoice and no order gets
 * more than its balance. The person who records it is the collector.
 */
export const recordOfflinePayment = defineCommand({
  name: "payment.recordOffline",
  permission: "payment.collect",
  input: z.object({ input: paymentInput }),
  async run(scope, { input }) {
    const { tx, tenantId, now } = scope;
    await lockCurrency(tx, tenantId);
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    const errors: UserError[] = [];
    const method = input.method.toLowerCase();
    if (input.amount.currency !== currency) errors.push(invalid(["input", "amount"], "The amount must be in the currency of the company.", "wrong_currency"));
    if (input.amount.amount <= ZERO) errors.push(invalid(["input", "amount"], "The amount must be above zero."));
    const note = input.note?.trim() || null;
    if (note && note.length > REASON_MAX) errors.push(invalid(["input", "note"], "The note is too long.", "too_long"));
    if (input.receivedOn && !isCalendarDate(input.receivedOn)) errors.push(invalid(["input", "receivedOn"], "The date is not valid."));
    const customer = await tx.customer.findFirst({ where: { AND: [{ id: input.customerId }, customersInRange(scopeFilter(scope, "customer.read"))] } });
    const merged = customer && (await mergedCustomerError(scope, input.customerId, ["input", "customerId"]));
    if (merged) errors.push(merged);
    else if (!customer) errors.push(invalid(["input", "customerId"], "The customer does not exist."));
    if (input.allocations.length === 0 && !input.orderId) errors.push(invalid(["input", "allocations"], "Choose the invoices that get the money.", "required"));
    if (input.allocations.length > 0 && input.orderId) errors.push(invalid(["input", "orderId"], "Money goes on invoices or on an order, not both."));
    const sum = input.allocations.reduce((all, entry) => all + entry.amount.amount, ZERO);
    if (input.allocations.length > 0 && sum !== input.amount.amount) errors.push(invalid(["input", "allocations"], "The amounts on the invoices must add up to the payment."));
    // Ids in capitals name the same row in the database, so they are compared in lower case.
    if (new Set(input.allocations.map((entry) => entry.invoiceId.toLowerCase())).size !== input.allocations.length) errors.push(invalid(["input", "allocations"], "An invoice is named twice."));
    if (errors.length > 0) return refused(...errors);

    // The invoices or the order are locked, so two payments at once cannot both take the same balance.
    const range = scopeFilter(scope, "payment.collect");
    const oldest = await oldestLocationId(tx);
    const guards: UserError[] = [];
    // All in one statement, in the order of their ids: two payments that name the same invoices in another order would
    // otherwise each hold one and wait for the other, and one of them would fail as a deadlock.
    const invoiceIds = input.allocations.map((entry) => entry.invoiceId).sort();
    if (invoiceIds.length > 0) await tx.$executeRaw`select 1 from invoice where id = any(${invoiceIds}::uuid[]) order by id for update`;
    const named = invoiceIds.length ? await tx.invoice.findMany({ where: { AND: [{ id: { in: invoiceIds } }, invoicesInRange(range, oldest)] } }) : [];
    const byId = new Map(named.map((invoice) => [invoice.id.toLowerCase(), invoice]));
    for (const [index, entry] of input.allocations.entries()) {
      const invoice = byId.get(entry.invoiceId.toLowerCase());
      const field = ["input", "allocations", String(index), "invoiceId"];
      if (!invoice || invoice.customerId !== input.customerId) errors.push(invalid(field, "The invoice is not one of this customer."));
      else if (entry.amount.currency !== currency || entry.amount.amount <= ZERO)
        errors.push(invalid(["input", "allocations", String(index), "amount"], "The amount must be above zero, in the currency of the company."));
      else if (!PAYABLE_STATUSES.includes(invoice.status)) errors.push(invalid(field, "The invoice does not wait for money."));
      else if (entry.amount.amount > invoice.balance) guards.push({ code: "GUARD_FAILED", reason: "amount_too_high", message: "More than the balance of the invoice.", field });
    }
    let locationId: string | null = null;
    if (input.orderId) {
      await tx.$executeRaw`select 1 from sales_order where id = ${input.orderId}::uuid for update`;
      const order = await tx.salesOrder.findFirst({ where: { AND: [{ id: input.orderId }, ordersInRange(range)] } });
      if (!order || order.customerId !== input.customerId || ["cancelled", "closed"].includes(order.status)) {
        errors.push(invalid(["input", "orderId"], "The order is not open for this customer."));
      } else if (await hasUnpaidInvoice(tx, order.id)) {
        errors.push(invalid(["input", "orderId"], "The order has an issued invoice. Put the money on it."));
      } else {
        locationId = order.locationId;
        const taken = await tx.payment.findMany({ where: { orderId: order.id, status: { in: COUNTING_PAYMENT_STATUSES } }, select: { id: true, amount: true, status: true } });
        const unallocatedOf = await unallocated(tx, taken);
        const forOrder = taken.map((payment) => ({ status: payment.status, unallocated: unallocatedOf.get(payment.id)! }));
        const invoices = (
          await tx.invoice.findMany({ where: { orderId: order.id }, select: { kind: true, status: true, total: true, balance: true, creditNotes: { select: { amount: true } } } })
        ).map((invoice) => ({ ...invoice, credited: invoice.creditNotes.reduce((sum, note) => sum + note.amount, ZERO) }));
        const lines = await tx.orderLine.findMany({ where: { orderId: order.id, removedAt: null }, select: ORDER_LINE_BILLING });
        if (input.amount.amount > orderBalance(order, invoices, unbilledAmount(lines), forOrder))
          guards.push({ code: "GUARD_FAILED", reason: "amount_too_high", message: "More than the balance of the order.", field: ["input", "amount"] });
      }
    }
    if (errors.length > 0) return refused(...errors);
    if (guards.length > 0) return refused(...guards);

    // Today at the location of the order, or the latest today among the locations of the invoices: a day is after
    // today only when it is so at every one of them, whatever their order in the list (#118).
    let today: string;
    if (locationId) today = dateInZone(now, (await tx.location.findUniqueOrThrow({ where: { id: locationId } })).timeZone);
    else {
      const invoices = await tx.invoice.findMany({ where: { id: { in: input.allocations.map((entry) => entry.invoiceId) } }, select: { orderId: true } });
      const zones = new Set<string>();
      for (const orderId of new Set(invoices.map((invoice) => invoice.orderId))) zones.add((await locationOfInvoice(tx, orderId)).timeZone);
      // Dates in the form YYYY-MM-DD compare as text in calendar order.
      today = [...zones].map((zone) => dateInZone(now, zone)).sort().at(-1)!;
    }
    // Dates in the form YYYY-MM-DD compare as text in calendar order.
    if (input.receivedOn && input.receivedOn > today) return refused(invalid(["input", "receivedOn"], "The money cannot be received after today.", "time_future"));
    const paymentId = newId();
    await tx.payment.create({
      data: {
        id: paymentId,
        tenantId,
        customerId: input.customerId,
        orderId: input.orderId ?? null,
        method,
        amount: input.amount.amount,
        capturedAmount: input.amount.amount,
        currency,
        collectedByEmployeeId: scope.access?.employeeId ?? null,
        receivedOn: new Date(input.receivedOn ?? today),
        idempotencyKey: newId(),
        note,
        createdAt: now,
        updatedAt: now,
      },
    });
    await created(scope, { workflow: PAYMENT, id: paymentId });
    await mustTransition(scope, { workflow: PAYMENT, id: paymentId }, "recorded_offline");
    for (const entry of input.allocations) {
      await allocate(scope, paymentId, entry.invoiceId, entry.amount.amount);
      await refreshBalance(scope, entry.invoiceId);
    }
    return ok({ id: paymentId });
  },
});

/**
 * Takes a recorded payment back, for a bounced check or a wrong entry. Its money leaves its invoices, which are open
 * again. A closed order stays closed.
 */
export const returnPayment = defineCommand({
  name: "payment.returned",
  permission: "payment.refund",
  input: z.object({ id, reason: z.string(), version }),
  async run(scope, { id: paymentId, reason, version: seen }) {
    const { tx } = scope;
    await tx.$executeRaw`select 1 from payment where id = ${paymentId}::uuid for no key update`;
    const payment = await tx.payment.findFirst({ where: { AND: [{ id: paymentId }, paymentsInRange(scopeFilter(scope, "payment.refund"), await oldestLocationId(tx))] } });
    if (!payment) return refused(notFound("payment"));
    const text = reason.trim();
    if (text.length > REASON_MAX) return refusedWith({ id: paymentId }, invalid(["reason"], "The reason is too long.", "too_long"));
    // Card payments are given back with a refund, which comes with the pilot.
    if (["card", "wallet"].includes(payment.method))
      return refusedWith({ id: paymentId }, { code: "GUARD_FAILED", reason: "card_payment", message: "A card payment is given back with a refund." });
    const result = await transition(scope, { workflow: PAYMENT, id: paymentId }, "payment_returned", { version: seen, reason: text || null });
    if (!result.ok) return refusedWith({ id: paymentId }, ...result.errors);
    await tx.payment.update({ where: { id: paymentId }, data: { failureReason: text } });
    return ok({ id: paymentId });
  },
});

/**
 * Puts credit of a payment on issued invoices of the same customer that wait for money (PILOT-B5), or that were written
 * off. Money of a payment taken for an order goes only on invoices of that order. Nothing moves by itself. No invoice
 * gets more than its balance, and the amounts cannot add up to more than the credit. The payment and the invoices are
 * locked, the invoices in the order of their ids, as recordOfflinePayment does.
 */
export const allocatePayment = defineCommand({
  name: "payment.allocate",
  permission: "invoice.manage",
  input: z.object({ id, allocations: z.array(z.object({ invoiceId: id, amount: money })), version }),
  async run(scope, input) {
    const { tx } = scope;
    await tx.$executeRaw`select 1 from payment where id = ${input.id}::uuid for no key update`;
    const payment = await tx.payment.findFirst({ where: { AND: [{ id: input.id }, paymentsInRange(scopeFilter(scope, "invoice.manage"), await oldestLocationId(tx))] } });
    if (!payment) return refused(notFound("payment"));
    const current = { id: payment.id };
    if (input.version != null && input.version !== payment.version)
      return refusedWith(current, { code: "CONFLICT", reason: "version_old", message: "The payment was changed in the meantime." });
    if (!COUNTING_PAYMENT_STATUSES.includes(payment.status)) return refusedWith(current, { code: "INVALID_TRANSITION", message: "Only a received payment has credit." });
    const errors: UserError[] = [];
    if (input.allocations.length === 0) errors.push(invalid(["allocations"], "Choose the invoices that get the credit.", "required"));
    if (new Set(input.allocations.map((entry) => entry.invoiceId.toLowerCase())).size !== input.allocations.length) errors.push(invalid(["allocations"], "An invoice is named twice."));
    if (errors.length > 0) return refusedWith(current, ...errors);

    const invoiceIds = input.allocations.map((entry) => entry.invoiceId.toLowerCase()).sort();
    await tx.$executeRaw`select 1 from invoice where id = any(${invoiceIds}::uuid[]) order by id for update`;
    const named = await tx.invoice.findMany({ where: { AND: [{ id: { in: invoiceIds } }, invoicesInRange(scopeFilter(scope, "invoice.manage"), await oldestLocationId(tx))] } });
    const byId = new Map(named.map((invoice) => [invoice.id, invoice]));
    const guards: UserError[] = [];
    for (const [index, entry] of input.allocations.entries()) {
      const invoice = byId.get(entry.invoiceId.toLowerCase());
      const field = ["allocations", String(index), "invoiceId"];
      if (!invoice || invoice.customerId !== payment.customerId) errors.push(invalid(field, "The invoice is not one of this customer."));
      // Money taken for an order is kept for that order: it goes only on its invoices (Customer.credit leaves it out).
      else if (payment.orderId && invoice.orderId !== payment.orderId) errors.push(invalid(field, "The money of this payment is kept for its order.", "other_order"));
      else if (entry.amount.currency !== payment.currency || entry.amount.amount <= ZERO)
        errors.push(invalid(["allocations", String(index), "amount"], "The amount must be above zero, in the currency of the company."));
      else if (!PAYABLE_STATUSES.includes(invoice.status)) errors.push(invalid(field, "The invoice does not wait for money."));
      else if (entry.amount.amount > invoice.balance) guards.push({ code: "GUARD_FAILED", reason: "amount_too_high", message: "More than the balance of the invoice.", field });
    }
    if (errors.length > 0) return refusedWith(current, ...errors);
    if (guards.length > 0) return refusedWith(current, ...guards);
    const sum = input.allocations.reduce((all, entry) => all + entry.amount.amount, ZERO);
    if (sum > (await unallocated(tx, [payment])).get(payment.id)!) return refusedWith(current, invalid(["allocations"], "More than the credit of the payment.", "more_than_left"));
    for (const entry of input.allocations) {
      await allocate(scope, payment.id, entry.invoiceId.toLowerCase(), entry.amount.amount);
      await refreshBalance(scope, entry.invoiceId.toLowerCase());
    }
    await tx.payment.update({ where: { id: payment.id }, data: { version: { increment: 1 }, updatedAt: scope.now } });
    return ok({ id: payment.id });
  },
});
