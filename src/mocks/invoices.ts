import type { GraphQLFieldResolver } from "graphql";
import { calculatePrice, lineTotals } from "@/modules/catalog/pricing";
import { paidOf } from "@/modules/finance/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockRecord, Store } from "./store";
import { DAY_MS } from "@/platform/time/units";

// Invoices and payments of the mock (MVP-F9), with the rules of MVP-B8: numbers on issue, due after 14 days, money
// taken for an order put on its invoice, payments on invoices or kept for an order, and taking them back. After every
// change the balances of invoices, orders and customers are calculated again, as the server does.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;
type Money = { amount: string; currency: string };

interface InvoiceDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  actorName: (context: GraphQLContext) => string;
}

const DUE_DAYS = 14;
/** The rate of alpha for free text, as its tax rate of now. */
const COMPANY_RATE = "0.08875";
const ZERO = BigInt(0);
const UNPAID = ["OPEN", "PARTIALLY_PAID"];
const ISSUED = ["OPEN", "PARTIALLY_PAID", "PAID", "UNCOLLECTIBLE"];
const COUNTING = ["SUCCEEDED", "PARTIALLY_REFUNDED", "DISPUTED"];
/** Statuses of an order that a new draft by hand can bill, as in src/modules/finance/commands.ts. */
const INVOICEABLE_ORDER_STATUSES = new Set(["CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"]);
/** A tiny PDF for the download link of an issued invoice: the mock has no worker that makes one. */
const PDF_URL = "data:application/pdf;base64,JVBERi0xLjcKJSVFT0YK";

const money = (amount: bigint): Money => ({ __typename: "Money", amount: String(amount), currency: "USD" }) as Money;
const cents = (value: unknown) => BigInt((value as Money | null)?.amount ?? 0);
const ref = (type: string, id: string) => ({ __ref: type, id });
/** UTC+14, the time zone that reaches a new day first. */
const LATEST_ZONE_OFFSET_MS = 14 * 3_600_000;
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const nowIso = () => new Date().toISOString();
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const bump = (record: MockRecord, fields: Record<string, unknown>) => Object.assign(record, fields, { version: Number(record.version) + 1, updatedAt: nowIso() });

/** Active parts of payments on invoices: record of payment, invoice id and amount. */
function parts(store: Store) {
  return store
    .all("Payment")
    .flatMap((payment) =>
      COUNTING.includes(String(payment.status))
        ? ((payment.allocations ?? []) as { invoice: { id: string }; amount: Money }[]).map((part) => ({ payment, invoiceId: part.invoice.id, amount: cents(part.amount) }))
        : [],
    );
}

/** The credit notes that the mock issued; the generator also makes some, with no money behind them. */
const issuedCreditNotes = (store: Store) => store.all("CreditNote").filter((note) => note.mockIssued === true);

/** The credit notes of an invoice (PILOT-F5), oldest first. */
function creditNotesOf(store: Store, invoiceId: string): MockRecord[] {
  return issuedCreditNotes(store)
    .filter((note) => idOf(note.invoice) === invoiceId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** The sum of the credit notes of an invoice. */
function creditedOn(store: Store, invoiceId: string): bigint {
  return creditNotesOf(store, invoiceId).reduce((sum, note) => sum + cents(note.amount), ZERO);
}

/** Money paid on an invoice above what it asks for after its credit notes: credit of the customer. */
function overpaid(store: Store, invoice: MockRecord): bigint {
  if (typeof invoice.mockPaid !== "string") return ZERO;
  const above = BigInt(invoice.mockPaid) - (cents(invoice.total) - creditedOn(store, invoice.id));
  return above > ZERO ? above : ZERO;
}

/** The money fields of an invoice that the mock works out from its lines, as the server does. */
export const INVOICE_MONEY_FIELDS = ["subtotal", "discount", "tax", "taxes", "paid"];

/** Subtotal, discounts, tax of each rate and money paid of an invoice, from its lines, total and balance (#357). */
export function invoiceMoney(invoice: MockRecord): Record<string, unknown> {
  const lines = ((invoice.lines ?? []) as { total: Money; discount?: Money | null; taxRate?: string }[]).map((line) => ({
    total: cents(line.total),
    discount: cents(line.discount),
    taxRate: String(line.taxRate ?? "0"),
  }));
  const totals = lineTotals(lines);
  return {
    subtotal: money(lines.reduce((sum, line) => sum + line.total, ZERO)),
    discount: money(totals.discount),
    tax: money(totals.taxes.reduce((sum, entry) => sum + entry.tax, ZERO)),
    taxes: totals.taxes.map((entry) => ({ __typename: "TaxAmount", rate: entry.rate, amount: money(entry.tax) })),
    // With credit notes (PILOT-F5) the total less the balance is no longer what was paid: settleBalances keeps it.
    paid: money(typeof invoice.mockPaid === "string" ? BigInt(invoice.mockPaid) : paidOf(String(invoice.status), cents(invoice.total), cents(invoice.balance))),
  };
}

/** Balance and status of each invoice, then of orders and customers, from the payments. */
export function settleBalances(store: Store): void {
  const paidOn = new Map<string, bigint>();
  for (const part of parts(store)) paidOn.set(part.invoiceId, (paidOn.get(part.invoiceId) ?? ZERO) + part.amount);
  for (const payment of store.all("Payment")) payment.refunds ??= [];
  for (const invoice of store.all("Invoice")) {
    invoice.creditNotes = creditNotesOf(store, invoice.id).map((note) => ref("CreditNote", note.id));
    if (!ISSUED.includes(String(invoice.status)) && invoice.status !== "DRAFT") continue;
    // Invoices of the fixtures may have money without payment records: their balance stays as it was given.
    if (!paidOn.has(invoice.id) && !invoice.mockSettled) continue;
    const paid = paidOn.get(invoice.id) ?? ZERO;
    // Credit notes lower what the invoice asks for; money paid above that is credit of the customer (settleCustomers).
    const owed = cents(invoice.total) - creditedOn(store, invoice.id);
    const balance = owed > paid ? owed - paid : ZERO;
    invoice.balance = money(balance);
    invoice.mockPaid = String(paid);
    // An invoice that will not be paid stays so until it is paid in full after all (PILOT-B5).
    if (invoice.status === "UNCOLLECTIBLE" && balance === ZERO) invoice.status = "PAID";
    else if (ISSUED.includes(String(invoice.status)) && invoice.status !== "UNCOLLECTIBLE") {
      invoice.status = balance === ZERO ? "PAID" : paid > ZERO ? "PARTIALLY_PAID" : "OPEN";
    }
  }
  const invoices = store.all("Invoice");
  for (const order of store.all("SalesOrder")) {
    const own = invoices.filter((invoice) => idOf(invoice.order) === order.id);
    const issued = own.filter((invoice) => ISSUED.includes(String(invoice.status)));
    const billed = new Set(
      own.filter((invoice) => invoice.status !== "VOID").flatMap((invoice) => ((invoice.lines ?? []) as { orderLineId?: string | null }[]).map((line) => line.orderLineId)),
    );
    for (const line of (order.lines ?? []) as MockRecord[]) line.isBilled = billed.has(line.id);
    // A draft made by hand, such as from the order page (#235), belongs to the order as the ones of the fixtures do.
    order.invoices = own.map((invoice) => ref("Invoice", invoice.id));
    if (order.status === "CANCELLED") order.balance = money(ZERO);
    else if (issued.length > 0) order.balance = money(issued.reduce((sum, invoice) => sum + cents(invoice.balance), ZERO));
    else if (order.mockSettled) {
      const taken = store
        .all("Payment")
        .filter((payment) => idOf(payment.order) === order.id && COUNTING.includes(String(payment.status)))
        .reduce((sum, payment) => sum + cents(payment.unallocated), ZERO);
      order.balance = money(cents(order.total) - taken);
    }
    // Closing: a paid invoice, none to issue or to pay, and every line billed.
    const lines = (order.lines ?? []) as MockRecord[];
    if (
      order.status === "COMPLETED" &&
      own.some((invoice) => invoice.status === "PAID") &&
      !own.some((invoice) => ["DRAFT", ...UNPAID].includes(String(invoice.status))) &&
      lines.every((line) => line.isBilled)
    ) {
      bump(order, { status: "CLOSED" });
    }
  }
  settleCustomers(store);
}

/**
 * What each customer has paid and owes, as the server counts them. Runs after each change of money, and once when the
 * example company is made, so its customers show their payments and open invoices from the first page (#357).
 */
export function settleCustomers(store: Store): void {
  const invoices = store.all("Invoice");
  const payments = store.all("Payment");
  for (const customer of store.all("Customer")) {
    const own = payments.filter((payment) => idOf(payment.customer) === customer.id && payment.status === "SUCCEEDED");
    // As the server: what a customer has paid is their payments that are not taken back (#233).
    customer.lifetimeValue = money(own.reduce((sum, payment) => sum + cents(payment.amount), ZERO));
    const owed = invoices
      .filter((invoice) => idOf(invoice.customer) === customer.id && UNPAID.includes(String(invoice.status)))
      .reduce((sum, invoice) => sum + cents(invoice.balance), ZERO);
    // As the server (#244): less the money taken for orders that is not on an invoice yet.
    const taken = own.filter((payment) => idOf(payment.order)).reduce((sum, payment) => sum + cents(payment.unallocated), ZERO);
    customer.balance = money(owed - taken);
    customer.credit = money(invoices.filter((invoice) => idOf(invoice.customer) === customer.id).reduce((sum, invoice) => sum + overpaid(store, invoice), ZERO));
  }
}

/** The oldest location of the company, where an invoice without an order belongs. */
function oldestLocationId(store: Store): string | null {
  return [...store.all("Location")].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id))[0]?.id ?? null;
}

/** As the server's invoicesWhere: the location of the order, or the oldest location without one. */
function invoiceAt(store: Store, invoice: MockRecord, locationId: string): boolean {
  const order = idOf(invoice.order) ? store.get("SalesOrder", idOf(invoice.order)!) : null;
  return order ? idOf(order.location) === locationId : oldestLocationId(store) === locationId;
}

/** As the server's paymentsWhere: the location of the order, or of an order of the invoices it paid. */
function paymentAt(store: Store, payment: MockRecord, locationId: string): boolean {
  const order = idOf(payment.order) ? store.get("SalesOrder", idOf(payment.order)!) : null;
  if (order) return idOf(order.location) === locationId;
  return ((payment.allocations ?? []) as { invoice: { id: string } }[]).some((part) => {
    const invoice = store.get("Invoice", part.invoice.id);
    const own = invoice && idOf(invoice.order) ? store.get("SalesOrder", idOf(invoice.order)!) : null;
    return own !== null && idOf(own.location) === locationId;
  });
}

/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const REASON_MAX = 2000;

/** Events of an invoice from the pilot transitions, which the MVP table of the mock does not have (PILOT-B5). */
export function pilotInvoiceEvents(status: string, session: { can: (permission: string) => boolean } | null | undefined): string[] {
  return UNPAID.includes(status) && session?.can("invoice.void") ? ["written_off"] : [];
}

/** A credit note of the invoice, numbered CN-1, CN-2 and so on in the company, with its share of the tax. */
function issueCreditNote(store: Store, invoice: MockRecord, amount: bigint, reason: string, now: string): MockRecord {
  const total = cents(invoice.total);
  const tax = total > ZERO ? (amount * cents(invoice.tax ?? invoiceMoney(invoice).tax)) / total : ZERO;
  return store.put({
    __typename: "CreditNote",
    id: newId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    number: `CN-${issuedCreditNotes(store).length + 1}`,
    invoice: ref("Invoice", invoice.id),
    amount: money(amount),
    tax: money(tax),
    reason,
    pdf: null,
    mockIssued: true,
  });
}

/** The main email of a customer, or null. */
function mainEmail(customer: MockRecord | null): string | null {
  const emails = ((customer?.contacts ?? []) as { kind: string; value: string; isPrimary?: boolean }[]).filter((contact) => contact.kind === "EMAIL");
  return (emails.find((contact) => contact.isPrimary) ?? emails[0])?.value ?? null;
}

export function invoiceResolvers(deps: InvoiceDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  const can = (context: GraphQLContext, permission: string) => context.session?.can(permission) ?? false;

  /** An invoice as the schema shows it to this person, with the events they may send now. */
  const invoiceView = (context: GraphQLContext, invoice: MockRecord): MockRecord => {
    const status = String(invoice.status);
    const events = [
      ...(status === "DRAFT" && can(context, "invoice.issue") ? ["issued"] : []),
      ...(status === "DRAFT" && can(context, "invoice.manage") ? ["discarded"] : []),
      ...(status === "OPEN" && can(context, "invoice.void") ? ["voided"] : []),
      ...pilotInvoiceEvents(status, context.session),
    ];
    const isOverdue = UNPAID.includes(status) && typeof invoice.dueAt === "string" && Date.parse(invoice.dueAt) < Date.now();
    return { ...invoice, allowedEvents: events, isOverdue };
  };
  const paymentView = (context: GraphQLContext, payment: MockRecord): MockRecord => ({
    ...payment,
    allowedEvents: payment.status === "SUCCEEDED" && payment.method !== "CARD" && can(context, "payment.refund") ? ["payment_returned"] : [],
  });

  /** The lines of a draft from the input: order lines whole, services at their price, free text with its price. */
  function linesOf(store: Store, invoice: { id: string | null; orderId: string | null }, input: Args[]) {
    const order = invoice.orderId ? store.get("SalesOrder", invoice.orderId) : null;
    const errors: ReturnType<typeof error>[] = [];
    if (input.length === 0) errors.push(error("VALIDATION", "required", "Add at least one line.", ["input", "lines"]));
    const taken = new Set(
      store
        .all("Invoice")
        .filter((other) => other.status !== "VOID" && other.id !== invoice.id)
        .flatMap((other) => ((other.lines ?? []) as { orderLineId?: string | null }[]).map((line) => line.orderLineId)),
    );
    const drafts = input.map((line, index) => {
      const at = (field: string) => ["input", "lines", String(index), field];
      const orderLine = line.orderLineId ? ((order?.lines ?? []) as MockRecord[]).find((entry) => entry.id === line.orderLineId) : null;
      if (line.orderLineId && !orderLine) errors.push(error("VALIDATION", "invalid", "The line is not one of the order of this invoice.", at("orderLineId")));
      if (orderLine && taken.has(orderLine.id)) errors.push(error("VALIDATION", "taken", "The line is already on another invoice.", at("orderLineId")));
      const item = line.catalogItemId ? store.get("CatalogItem", String(line.catalogItemId)) : null;
      const unitPrice = line.unitPrice
        ? BigInt(String((line.unitPrice as { amount: unknown }).amount))
        : orderLine
          ? cents(orderLine.unitPrice)
          : item
            ? cents(item.basePrice)
            : null;
      const description = String(line.description ?? "").trim() || String(orderLine?.description ?? item?.name ?? "");
      if (unitPrice === null) errors.push(error("VALIDATION", "required", "Enter a price.", at("unitPrice")));
      if (!description) errors.push(error("VALIDATION", "required", "Enter what the line is for.", at("description")));
      return {
        orderLineId: orderLine?.id ?? null,
        catalogItem: orderLine?.catalogItem ?? (item ? ref("CatalogItem", item.id) : null),
        description,
        quantity: String(line.quantity),
        unitPrice: unitPrice ?? ZERO,
        discount: line.discount ? BigInt(String((line.discount as { amount: unknown }).amount)) : orderLine ? cents(orderLine.discount) : ZERO,
        taxRate: String(orderLine?.taxRate ?? COMPANY_RATE),
      };
    });
    if (errors.length > 0) return { errors };
    const priced = calculatePrice(drafts);
    return {
      lines: drafts.map((line, index) => ({
        __typename: "DocumentLine",
        id: newId(),
        ...line,
        unitPrice: money(line.unitPrice),
        discount: line.discount > ZERO ? money(line.discount) : null,
        total: money(priced.lines[index].total),
      })),
      total: priced.total,
    };
  }

  const load = (context: GraphQLContext, args: Args, permission: string) => {
    const session = allowed(context, permission);
    const store = deps.storeOf(session.tenantId);
    const invoice = store.get("Invoice", String(args.id));
    if (!invoice) return { refusal: { invoice: null, errors: [error("NOT_FOUND", null, "No invoice has this id.", ["id"])] } };
    if (typeof args.version === "number" && args.version !== invoice.version) {
      return { refusal: { invoice: invoiceView(context, invoice), errors: [error("CONFLICT", "version_old", "The invoice was changed in the meantime.")] } };
    }
    return { store, invoice };
  };
  const answer = (context: GraphQLContext, store: Store, invoice: MockRecord) => {
    settleBalances(store);
    return { invoice: invoiceView(context, invoice), errors: [] };
  };

  const Query: Record<string, Resolver> = {
    invoices: (_parent, args, context) => {
      const session = allowed(context, "invoice.read");
      const store = deps.storeOf(session.tenantId);
      const statuses = (args.status as string[] | null | undefined) ?? null;
      const locationId = args.locationId ? String(args.locationId) : null;
      const rows = store
        .all("Invoice")
        .filter((invoice) => !locationId || invoiceAt(store, invoice, locationId))
        .map((invoice) => invoiceView(context, invoice))
        .filter(
          (invoice) =>
            (!statuses || statuses.includes(String(invoice.status))) &&
            (args.overdue == null || invoice.isOverdue === args.overdue) &&
            (!args.customerId || idOf(invoice.customer) === args.customerId) &&
            // PILOT-F7.D17: due on these days; the mock reads every due date in UTC.
            (!args.due || (typeof invoice.dueAt === "string" && invoice.dueAt.slice(0, 10) >= String((args.due as Args).from) && invoice.dueAt.slice(0, 10) <= String((args.due as Args).to))),
        )
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id));
      return deps.connection("InvoiceConnection", rows, args);
    },
    invoice: (_parent, args, context) => {
      const session = allowed(context, "invoice.read");
      const invoice = deps.storeOf(session.tenantId).get("Invoice", String(args.id));
      return invoice ? invoiceView(context, invoice) : null;
    },
    payments: (_parent, args, context) => {
      const session = allowed(context, "payment.read");
      const statuses = (args.status as string[] | null | undefined) ?? null;
      // Like the server: a period is on the time the payment was made, `to` excluded. ISO strings sort by time.
      const period = args.period ? { from: new Date(String((args.period as Args).from)).toISOString(), to: new Date(String((args.period as Args).to)).toISOString() } : null;
      const store = deps.storeOf(session.tenantId);
      const locationId = args.locationId ? String(args.locationId) : null;
      const rows = store
        .all("Payment")
        .filter((payment) => (!statuses || statuses.includes(String(payment.status))) && (!args.customerId || idOf(payment.customer) === args.customerId))
        .filter((payment) => !locationId || paymentAt(store, payment, locationId))
        .filter((payment) => !period || (String(payment.createdAt) >= period.from && String(payment.createdAt) < period.to))
        .map((payment) => paymentView(context, payment))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id));
      return deps.connection("PaymentConnection", rows, args);
    },
    payment: (_parent, args, context) => {
      const session = allowed(context, "payment.read");
      const payment = deps.storeOf(session.tenantId).get("Payment", String(args.id));
      return payment ? paymentView(context, payment) : null;
    },
  };

  const Mutation: Record<string, Resolver> = {
    invoiceSave: (_parent, args, context) => {
      const session = allowed(context, "invoice.manage");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as { customerId: string; orderId?: string | null; kind: string; lines: Args[]; dueAt?: string | null };
      const existing = args.id ? store.get("Invoice", String(args.id)) : null;
      if (args.id && !existing) return { invoice: null, errors: [error("NOT_FOUND", null, "No invoice has this id.", ["id"])] };
      if (existing && existing.status !== "DRAFT")
        return { invoice: invoiceView(context, existing), errors: [error("INVALID_TRANSITION", null, "Only a draft invoice can change.")] };
      const customer = store.get("Customer", input.customerId);
      if (!customer) return { invoice: null, errors: [error("VALIDATION", "invalid", "The customer does not exist.", ["input", "customerId"])] };
      // As src/modules/finance: a new draft bills an order from its confirmation on, also before its visit is finished (#235).
      const order = !existing && input.orderId ? store.get("SalesOrder", input.orderId) : null;
      if (order && !INVOICEABLE_ORDER_STATUSES.has(String(order.status)))
        return { invoice: null, errors: [error("VALIDATION", "invalid", "The order cannot be billed in its status: it is not confirmed yet, or it is closed.", ["input", "orderId"])] };
      const priced = linesOf(store, { id: existing?.id ?? null, orderId: input.orderId ?? null }, input.lines);
      if (priced.errors) return { invoice: existing ? invoiceView(context, existing) : null, errors: priced.errors };
      const fields = { lines: priced.lines, total: money(priced.total!), balance: money(priced.total!), dueAt: input.dueAt ?? null, mockSettled: true };
      if (existing) return answer(context, store, bump(existing, fields));
      const now = nowIso();
      const invoice = store.put({
        __typename: "Invoice",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        number: null,
        kind: input.kind,
        status: "DRAFT",
        customer: ref("Customer", customer.id),
        order: input.orderId ? ref("SalesOrder", input.orderId) : null,
        payments: [],
        issuedAt: null,
        pdf: null,
        sentTo: null,
        sentAt: null,
        sendFailedAt: null,
        paymentUrl: null,
        ...fields,
      });
      return answer(context, store, invoice);
    },
    invoiceIssue: (_parent, args, context) => {
      const loaded = load(context, args, "invoice.issue");
      if (loaded.refusal) return loaded.refusal;
      const { store, invoice } = loaded;
      if (invoice.status !== "DRAFT") return { invoice: invoiceView(context, invoice), errors: [error("INVALID_TRANSITION", null, "Only a draft invoice can be issued.")] };
      if (cents(invoice.total) <= ZERO)
        return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "total_not_positive", "The invoice has no lines or its total is zero.")] };
      const order = store.get("SalesOrder", idOf(invoice.order) ?? "");
      const location = store.get("Location", idOf(order?.location) ?? "") ?? store.all("Location")[0];
      if (!location?.address)
        return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "address_missing", "The location has no address, so no invoice can be issued.")] };
      const numbers = store.all("Invoice").flatMap((other) => (typeof other.number === "string" ? [Number(other.number.replace("INV-", ""))] : []));
      const issuedAt = nowIso();
      const number = `INV-${Math.max(0, ...numbers) + 1}`;
      const to = mainEmail(store.get("Customer", idOf(invoice.customer) ?? ""));
      bump(invoice, {
        number,
        status: "OPEN",
        issuedAt,
        dueAt: invoice.dueAt ?? new Date(Date.now() + DUE_DAYS * DAY_MS).toISOString(),
        mockSettled: true,
        pdf: {
          __typename: "File",
          id: newId(),
          createdAt: issuedAt,
          updatedAt: issuedAt,
          version: 1,
          name: `${number}.pdf`,
          mimeType: "application/pdf",
          size: "1024",
          scanState: "CLEAN",
          downloadUrl: PDF_URL,
        },
        sentTo: to,
        sentAt: to ? issuedAt : null,
      });
      // Money taken for the order goes on its invoice, the oldest payment first.
      let left = cents(invoice.total);
      for (const payment of store
        .all("Payment")
        .filter((entry) => order && idOf(entry.order) === order.id && COUNTING.includes(String(entry.status)) && cents(entry.unallocated) > ZERO)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
        if (left <= ZERO) break;
        const amount = cents(payment.unallocated) < left ? cents(payment.unallocated) : left;
        payment.allocations = [...((payment.allocations ?? []) as unknown[]), { __typename: "PaymentAllocation", invoice: ref("Invoice", invoice.id), amount: money(amount) }];
        payment.unallocated = money(cents(payment.unallocated) - amount);
        invoice.payments = [...((invoice.payments ?? []) as unknown[]), ref("Payment", payment.id)];
        left -= amount;
      }
      return answer(context, store, invoice);
    },
    invoiceSend: (_parent, args, context) => {
      const loaded = load(context, args, "invoice.issue");
      if (loaded.refusal) return loaded.refusal;
      const { store, invoice } = loaded;
      if (!ISSUED.includes(String(invoice.status)))
        return { invoice: invoiceView(context, invoice), errors: [error("INVALID_TRANSITION", null, "Only an issued invoice can be sent.")] };
      const to = (typeof args.email === "string" && args.email.trim()) || mainEmail(store.get("Customer", idOf(invoice.customer) ?? ""));
      if (!to) return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "email_missing", "No address is given and the customer has none.", ["email"])] };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { invoice: invoiceView(context, invoice), errors: [error("VALIDATION", "invalid", "The email is not valid.", ["email"])] };
      return answer(context, store, bump(invoice, { sentTo: to.toLowerCase(), sentAt: nowIso(), sendFailedAt: null }));
    },
    invoiceDiscard: (_parent, args, context) => {
      const loaded = load(context, args, "invoice.manage");
      if (loaded.refusal) return loaded.refusal;
      const { store, invoice } = loaded;
      if (invoice.status !== "DRAFT") return { invoice: invoiceView(context, invoice), errors: [error("INVALID_TRANSITION", null, "Only a draft can be discarded.")] };
      return answer(context, store, bump(invoice, { status: "VOID" }));
    },
    invoiceVoid: (_parent, args, context) => {
      const loaded = load(context, args, "invoice.void");
      if (loaded.refusal) return loaded.refusal;
      const { store, invoice } = loaded;
      if (invoice.status !== "OPEN") return { invoice: invoiceView(context, invoice), errors: [error("INVALID_TRANSITION", null, "Only an open invoice can be voided.")] };
      if (!String(args.reason ?? "").trim()) return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "reason_missing", "A reason is needed.")] };
      if (parts(store).some((part) => part.invoiceId === invoice.id))
        return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "has_payments", "The invoice has payments and cannot be voided.")] };
      return answer(context, store, bump(invoice, { status: "VOID", voidReason: String(args.reason).trim() }));
    },
    paymentRecordOffline: (_parent, args, context) => {
      const session = allowed(context, "payment.collect");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as {
        customerId: string;
        method: string;
        amount: { amount: unknown };
        allocations: { invoiceId: string; amount: { amount: unknown } }[];
        orderId?: string | null;
        receivedOn?: string | null;
        note?: string | null;
      };
      const amount = BigInt(String(input.amount.amount));
      const refuse = (code: string, reason: string | null, message: string, field: string[]) => ({ payment: null, errors: [error(code, reason, message, field)] });
      if (!["CASH", "CHECK", "BANK"].includes(input.method))
        return refuse("VALIDATION", "invalid", "Only cash, check and bank transfer are recorded by hand.", ["input", "method"]);
      if (amount <= ZERO) return refuse("VALIDATION", "invalid", "The amount must be above zero.", ["input", "amount"]);
      const order = input.orderId ? store.get("SalesOrder", input.orderId) : null;
      if (order && idOf(order.customer) !== input.customerId) return refuse("VALIDATION", "invalid", "The order is not open for this customer.", ["input", "orderId"]);
      // The mock knows no time zone of the location, so it takes the zone that is furthest ahead.
      if (input.receivedOn && input.receivedOn > new Date(Date.now() + LATEST_ZONE_OFFSET_MS).toISOString().slice(0, 10))
        return refuse("VALIDATION", "time_future", "The money cannot be received after today.", ["input", "receivedOn"]);
      if (input.allocations.length === 0 && !order) return refuse("VALIDATION", "required", "Choose the invoices that get the money.", ["input", "allocations"]);
      const sum = input.allocations.reduce((all, entry) => all + BigInt(String(entry.amount.amount)), ZERO);
      if (input.allocations.length > 0 && sum !== amount)
        return refuse("VALIDATION", "invalid", "The amounts on the invoices must add up to the payment.", ["input", "allocations"]);
      for (const [index, entry] of input.allocations.entries()) {
        const invoice = store.get("Invoice", entry.invoiceId);
        if (!invoice || idOf(invoice.customer) !== input.customerId)
          return refuse("VALIDATION", "invalid", "The invoice is not one of this customer.", ["input", "allocations", String(index), "invoiceId"]);
        if (![...UNPAID, "UNCOLLECTIBLE"].includes(String(invoice.status)))
          return refuse("VALIDATION", "invalid", "The invoice does not wait for money.", ["input", "allocations", String(index), "invoiceId"]);
        if (BigInt(String(entry.amount.amount)) > cents(invoice.balance))
          return refuse("GUARD_FAILED", "amount_too_high", "More than the balance of the invoice.", ["input", "allocations", String(index), "invoiceId"]);
      }
      if (order && amount > cents(order.balance)) return refuse("GUARD_FAILED", "amount_too_high", "More than the balance of the order.", ["input", "amount"]);
      const now = nowIso();
      const payment = store.put({
        __typename: "Payment",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        customer: ref("Customer", input.customerId),
        method: input.method,
        status: "SUCCEEDED",
        amount: money(amount),
        refunded: money(ZERO),
        allocations: input.allocations.map((entry) => ({
          __typename: "PaymentAllocation",
          invoice: ref("Invoice", entry.invoiceId),
          amount: money(BigInt(String(entry.amount.amount))),
        })),
        order: order ? ref("SalesOrder", order.id) : null,
        unallocated: money(order ? amount : ZERO),
        receivedOn: input.receivedOn ?? now.slice(0, 10),
        collectedBy: { __typename: "Employee", id: newId(), fullName: deps.actorName(context) },
        receipt: null,
        failureReason: null,
        note: input.note ?? null,
      });
      for (const entry of input.allocations) {
        const invoice = store.get("Invoice", entry.invoiceId)!;
        invoice.payments = [...((invoice.payments ?? []) as unknown[]), ref("Payment", payment.id)];
        invoice.mockSettled = true;
      }
      if (order) {
        order.mockSettled = true;
        order.payments = [...((order.payments ?? []) as unknown[]), ref("Payment", payment.id)];
      }
      settleBalances(store);
      return { payment: paymentView(context, payment), errors: [] };
    },
    paymentReturned: (_parent, args, context) => {
      const session = allowed(context, "payment.refund");
      const store = deps.storeOf(session.tenantId);
      const payment = store.get("Payment", String(args.id));
      if (!payment) return { payment: null, errors: [error("NOT_FOUND", null, "No payment has this id.", ["id"])] };
      if (payment.status !== "SUCCEEDED")
        return { payment: paymentView(context, payment), errors: [error("INVALID_TRANSITION", null, "Only a received payment can be taken back.")] };
      if (!String(args.reason ?? "").trim()) return { payment: paymentView(context, payment), errors: [error("GUARD_FAILED", "reason_missing", "A reason is needed.")] };
      for (const part of (payment.allocations ?? []) as { invoice: { id: string } }[]) {
        const invoice = store.get("Invoice", part.invoice.id);
        if (invoice) invoice.mockSettled = true;
      }
      const order = store.get("SalesOrder", idOf(payment.order) ?? "");
      if (order) order.mockSettled = true;
      bump(payment, { status: "FAILED", failureReason: String(args.reason).trim(), allocations: [] });
      settleBalances(store);
      return { payment: paymentView(context, payment), errors: [] };
    },

    // PILOT-B5 (#388), as Игорь described the contract on 2026-12-22: the credit of the customer is given back first,
    // then the part of the invoice. With a credit note the invoice stays paid; without, its part is owed again.
    paymentRefund: (_parent, args, context) => {
      const session = allowed(context, "payment.refund");
      const store = deps.storeOf(session.tenantId);
      const payment = store.get("Payment", String(args.id));
      if (!payment) return { payment: null, errors: [error("NOT_FOUND", null, "No payment has this id.", ["id"])] };
      const refuse = (...rest: Parameters<typeof error>) => ({ payment: paymentView(context, payment), errors: [error(...rest)] });
      if (typeof args.version === "number" && args.version !== payment.version) return refuse("CONFLICT", "version_old", "The payment was changed in the meantime.");
      if (!["SUCCEEDED", "PARTIALLY_REFUNDED"].includes(String(payment.status))) return refuse("GUARD_FAILED", "not_refundable", "Only money that came in can be given back.");
      const input = args.amount as { amount: unknown; currency: unknown };
      if (input.currency !== (payment.amount as Money).currency)
        return refuse("VALIDATION", "wrong_currency", "The amount must be in the currency of the payment.", ["amount"]);
      const amount = BigInt(String(input.amount));
      if (amount <= ZERO) return refuse("VALIDATION", "not_positive", "The amount must be more than zero.", ["amount"]);
      const reason = String(args.reason ?? "").trim();
      if (!reason) return refuse("VALIDATION", "required", "A reason is needed.", ["reason"]);
      if (reason.length > REASON_MAX) return refuse("VALIDATION", "too_long", "The reason is too long.", ["reason"]);
      const refunds = ((payment.refunds ?? []) as { id: string }[]).map((entry) => store.get("Refund", entry.id)).filter((entry) => entry !== null);
      const left = cents(payment.amount) - refunds.filter((entry) => !entry.failedAt).reduce((sum, entry) => sum + cents(entry.amount), ZERO);
      if (amount > left) return refuse("VALIDATION", "more_than_left", "The amount is more than is left of the payment.", ["amount"]);

      type Part = { invoice: { id: string }; amount: Money };
      const allocations = (payment.allocations ?? []) as Part[];
      // The credit in the mock: what this payment paid above the invoices it is on.
      let fromCredit = ZERO;
      for (const part of allocations) {
        const invoice = store.get("Invoice", part.invoice.id);
        const over = invoice ? overpaid(store, invoice) : ZERO;
        const take = [over, cents(part.amount), amount - fromCredit].reduce((low, value) => (value < low ? value : low));
        fromCredit += take > ZERO ? take : ZERO;
      }
      const fromInvoice = amount - fromCredit;
      let invoiceId = args.invoiceId ? String(args.invoiceId) : null;
      if (invoiceId && !allocations.some((part) => part.invoice.id === invoiceId)) return refuse("VALIDATION", "invalid", "The invoice is not one of this payment.", ["invoiceId"]);
      if (fromInvoice > ZERO && !invoiceId) {
        if (allocations.length !== 1) return refuse("VALIDATION", "invoice_required", "Choose the invoice the money is given back from.", ["invoiceId"]);
        invoiceId = allocations[0].invoice.id;
      }
      const onInvoice = allocations.find((part) => part.invoice.id === invoiceId);
      if (fromInvoice > ZERO && (!onInvoice || fromInvoice > cents(onInvoice.amount)))
        return refuse("VALIDATION", "more_than_left", "The amount is more than the money of this payment on the invoice.", ["amount"]);

      // Take the credit from the over-paid invoices of the payment, then the invoice part.
      let credit = fromCredit;
      const lowered = allocations.map((part) => {
        const invoice = store.get("Invoice", part.invoice.id);
        const over = invoice ? overpaid(store, invoice) : ZERO;
        const take = [over, cents(part.amount), credit].reduce((low, value) => (value < low ? value : low));
        credit -= take > ZERO ? take : ZERO;
        const rest = cents(part.amount) - (take > ZERO ? take : ZERO) - (part.invoice.id === invoiceId ? fromInvoice : ZERO);
        return { ...part, amount: money(rest) };
      });
      const now = nowIso();
      const invoice = invoiceId ? store.get("Invoice", invoiceId) : null;
      const creditNote =
        args.creditNote && fromInvoice > ZERO && invoice ? issueCreditNote(store, invoice, fromInvoice, reason, now) : null;
      const refund = store.put({
        __typename: "Refund",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        amount: money(amount),
        reason,
        invoice: invoice && fromInvoice > ZERO ? ref("Invoice", invoice.id) : null,
        creditNote: creditNote ? ref("CreditNote", creditNote.id) : null,
        // Cash, check and bank are handed over by the company at once; a card refund waits for Stripe.
        settledAt: ["CARD", "WALLET"].includes(String(payment.method)) ? null : now,
        failedAt: null,
      });
      for (const part of allocations) {
        const own = store.get("Invoice", part.invoice.id);
        if (own) own.mockSettled = true;
      }
      const given = cents(payment.amount) - left + amount;
      const refundIds = [...((payment.refunds ?? []) as { id: string }[]).map((entry) => entry.id), refund.id];
      // `refunded` is the sum of the settled refunds; a card refund counts once Stripe answers.
      const settled = refundIds.map((id) => store.get("Refund", id)).filter((entry) => entry?.settledAt && !entry.failedAt).reduce((sum, entry) => sum + cents(entry!.amount), ZERO);
      bump(payment, {
        allocations: lowered,
        refunds: refundIds.map((id) => ref("Refund", id)),
        refunded: money(settled),
        status: given === cents(payment.amount) ? "REFUNDED" : "PARTIALLY_REFUNDED",
      });
      settleBalances(store);
      return { payment: paymentView(context, payment), errors: [] };
    },

    creditNoteIssue: (_parent, args, context) => {
      const session = allowed(context, "invoice.void");
      const store = deps.storeOf(session.tenantId);
      const invoice = store.get("Invoice", String(args.invoiceId));
      if (!invoice) return { creditNote: null, errors: [error("NOT_FOUND", null, "No invoice has this id.", ["invoiceId"])] };
      const refuse = (...rest: Parameters<typeof error>) => ({ creditNote: null, errors: [error(...rest)] });
      if (!ISSUED.includes(String(invoice.status))) return refuse("INVALID_TRANSITION", null, "A draft or a void invoice gets no credit note.");
      const input = args.amount as { amount: unknown; currency: unknown };
      if (input.currency !== (invoice.total as Money).currency) return refuse("VALIDATION", "wrong_currency", "The amount must be in the currency of the invoice.", ["amount"]);
      const amount = BigInt(String(input.amount));
      if (amount <= ZERO) return refuse("VALIDATION", "not_positive", "The amount must be more than zero.", ["amount"]);
      if (amount > cents(invoice.total) - creditedOn(store, invoice.id))
        return refuse("VALIDATION", "more_than_left", "The amount is more than the invoice less its credit notes.", ["amount"]);
      const reason = String(args.reason ?? "").trim();
      if (!reason) return refuse("VALIDATION", "required", "A reason is needed.", ["reason"]);
      const creditNote = issueCreditNote(store, invoice, amount, reason, nowIso());
      invoice.mockSettled = true;
      settleBalances(store);
      return { creditNote, errors: [] };
    },

    invoiceWriteOff: (_parent, args, context) => {
      const loaded = load(context, args, "invoice.void");
      if (loaded.refusal) return loaded.refusal;
      const { store, invoice } = loaded;
      const reason = String(args.reason ?? "").trim();
      if (!reason) return { invoice: invoiceView(context, invoice), errors: [error("GUARD_FAILED", "reason_missing", "A reason is needed.")] };
      if (!UNPAID.includes(String(invoice.status)))
        return { invoice: invoiceView(context, invoice), errors: [error("INVALID_TRANSITION", null, "Only an open invoice can be marked as not to be paid.")] };
      bump(invoice, { status: "UNCOLLECTIBLE", writeOffReason: reason });
      return answer(context, store, invoice);
    },
  };

  return { Query, Mutation };
}
