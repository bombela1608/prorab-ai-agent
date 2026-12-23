import { afterAll, describe, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { createFakePaymentProvider, setPaymentProvider, type FakeMessage, type FakePaymentProvider } from "@/platform/payments";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { handleProviderMessage, PAYMENT_MESSAGE_SOURCE, PROVIDER_MESSAGE_RECEIVED, receiveProviderMessage } from "./provider-messages";
import { REFUND_REQUESTED, sendRefund } from "./refunds";

// PILOT-B5 "Done when 2" (#387): random sequences of invoices, deposits, payments, allocations, credit notes, refunds,
// write-offs and disputes keep every balance right. A small model below says what each step should do, from the rules of the
// story; after every step the balances, statuses and allocations in the database and the credit of the customer must
// match it. Only the fake payment provider is used, and nothing goes over the network.
//
// The seeds are fixed, so a run is the same each time. SEQUENCES sets how many run (15 here, 1,000 with
// `npm run test:sequences`), SEQUENCE_SEED the first seed. A failing sequence prints its seed, the line to run it alone,
// and its steps.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const HOOK_URL = "https://app.example.test/hooks/stripe";
// 15 take about 25 seconds on a laptop, so the normal run stays well under a minute in CI.
const SEQUENCES = Number(process.env.SEQUENCES ?? 15);
const FIRST_SEED = Number(process.env.SEQUENCE_SEED ?? 387);
const MIN_STEPS = 6;
const MAX_STEPS = 18;
/** A new company after this many sequences: in one company that grows, each step gets slower. */
const SEQUENCES_PER_COMPANY = 50;
/** One sequence takes some seconds; a slow machine gets room. */
const SEQUENCE_MS = 60_000;

const SAVE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }";
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }";
const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }";
const RETURNED = "mutation($id: ID!, $reason: String!) { paymentReturned(id: $id, reason: $reason) { errors { code reason } } }";
const ALLOCATE = "mutation($id: ID!, $allocations: [PaymentAllocationInput!]!) { paymentAllocate(id: $id, allocations: $allocations) { errors { code reason } } }";
const REFUND = `mutation($id: ID!, $amount: MoneyInput!, $reason: String!, $creditNote: Boolean!, $invoiceId: ID) {
  paymentRefund(id: $id, amount: $amount, reason: $reason, creditNote: $creditNote, invoiceId: $invoiceId) { errors { code reason } } }`;
const CREDIT = "mutation($invoiceId: ID!, $amount: MoneyInput!, $reason: String!) { creditNoteIssue(invoiceId: $invoiceId, amount: $amount, reason: $reason) { errors { code reason } } }";
const WRITE_OFF = "mutation($id: ID!, $reason: String!) { invoiceWriteOff(id: $id, reason: $reason) { errors { code reason } } }";
const CREDIT_READ = "query($id: ID!) { customer(id: $id) { credit { amount } } }";
const ORDER_CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id total { amount } lines { id } } errors { code reason } } }";
const ISSUED_READ = "mutation($id: ID!) { invoiceIssue(id: $id) { invoice { total { amount } } errors { code reason } } }";
/** The price of the one service of the orders, in cents. */
const SERVICE_PRICE = 10_000;
const MAX_QUANTITY = 5;

let founder: TestLogin;
let company: { id: string; slug: string };
let account: string;
let provider: FakePaymentProvider;
let serviceId: string;
let locationId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

afterAll(async () => {
  setPaymentProvider(null);
  await owner.$disconnect();
});


/**
 * A company with a connected account of the fake provider and one service for orders. Each has its own founder: sign-up
 * lets one login make only a few companies an hour.
 */
async function newCompany() {
  founder = await createLogin(owner, "Sam Sequence");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  account = `acct_${newId()}`;
  const stripe = await owner.integrationProvider.findUniqueOrThrow({ where: { key: PAYMENT_MESSAGE_SOURCE } });
  await owner.integrationConnection.create({ data: { id: newId(), tenantId: company.id, providerId: stripe.id, status: "connected", externalAccountId: account } });
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
    input: { kind: "SERVICE", name: "Deck build", unit: "job", durationMinutes: 60, price: usd(SERVICE_PRICE) },
  });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
}

/** mulberry32: a small generator that gives the same numbers for the same seed. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}

// The model. Amounts are in cents and small, so numbers are exact.

type RefundState = "pending" | "settled" | "failed";
interface ModelRefund {
  id: string;
  amount: number;
  invoiceId: string | null;
  creditNote: boolean;
  state: RefundState;
  providerRef: string | null;
}
interface ModelPayment {
  id: string;
  method: "cash" | "card";
  ref: string | null;
  captured: number;
  status: string;
  refunds: ModelRefund[];
  dispute: { ref: string; state: "open" | "won" | "lost" } | null;
}
interface ModelOrder {
  id: string;
  total: number;
  lineId: string;
  depositId: string;
  finalIssued: boolean;
}
interface ModelInvoice {
  id: string;
  kind: "standalone" | "deposit" | "final";
  orderId: string | null;
  total: number;
  creditNotes: number;
  status: string;
  /** Live allocations, the newest last. */
  allocations: { paymentId: string; amount: number; seq: number }[];
}

const COUNTING = ["succeeded", "partially_refunded", "disputed"];
const REFUNDABLE = ["succeeded", "partially_refunded"];
const PAYABLE = ["open", "partially_paid", "uncollectible"];
const ISSUED = ["open", "partially_paid", "paid", "uncollectible"];

class Model {
  invoices: ModelInvoice[] = [];
  payments: ModelPayment[] = [];
  orders: ModelOrder[] = [];
  private seq = 0;

  payment = (id: string) => this.payments.find((payment) => payment.id === id)!;
  invoice = (id: string) => this.invoices.find((invoice) => invoice.id === id)!;
  counting = (paymentId: string) => COUNTING.includes(this.payment(paymentId).status);
  refunds = () => this.payments.flatMap((payment) => payment.refunds);

  moneyOn = (invoice: ModelInvoice) => invoice.allocations.filter((allocation) => this.counting(allocation.paymentId)).reduce((sum, allocation) => sum + allocation.amount, 0);
  credited = (invoice: ModelInvoice) =>
    invoice.creditNotes + this.refunds().filter((refund) => refund.invoiceId === invoice.id && refund.creditNote && refund.state === "pending").reduce((sum, refund) => sum + refund.amount, 0);
  waiting = (invoice: ModelInvoice) =>
    this.payments
      .filter((payment) => COUNTING.includes(payment.status))
      .flatMap((payment) => payment.refunds)
      .filter((refund) => refund.invoiceId === invoice.id && !refund.creditNote && refund.state === "pending")
      .reduce((sum, refund) => sum + refund.amount, 0);
  /** Balance = total − credited − money on it, less the refunds that wait for the provider, down to zero. */
  balance(invoice: ModelInvoice) {
    const owed = invoice.total - this.credited(invoice) - this.moneyOn(invoice);
    if (owed <= 0) return owed;
    return Math.max(owed - this.waiting(invoice), 0);
  }
  onInvoice = (paymentId: string, invoiceId: string) =>
    this.invoice(invoiceId)
      .allocations.filter((allocation) => allocation.paymentId === paymentId)
      .reduce((sum, allocation) => sum + allocation.amount, 0);
  given = (payment: ModelPayment) => payment.refunds.filter((refund) => refund.state !== "failed").reduce((sum, refund) => sum + refund.amount, 0);
  settled = (payment: ModelPayment) => payment.refunds.filter((refund) => refund.state === "settled").reduce((sum, refund) => sum + refund.amount, 0);
  unallocated = (payment: ModelPayment) =>
    payment.captured - this.invoices.reduce((sum, invoice) => sum + this.onInvoice(payment.id, invoice.id), 0) - this.given(payment);
  credit = () => this.payments.filter((payment) => COUNTING.includes(payment.status)).reduce((sum, payment) => sum + Math.max(this.unallocated(payment), 0), 0);

  /** The status that the balance gives an issued invoice, as the guards of balance_changed choose it. */
  refresh() {
    for (const invoice of this.invoices) {
      const balance = this.balance(invoice);
      if (invoice.status === "uncollectible") invoice.status = balance <= 0 ? "paid" : "uncollectible";
      else invoice.status = balance <= 0 ? "paid" : this.moneyOn(invoice) > 0 ? "partially_paid" : "open";
    }
  }

  allocate(paymentId: string, invoiceId: string, amount: number) {
    this.invoice(invoiceId).allocations.push({ paymentId, amount, seq: this.seq++ });
  }

  /** Takes money off an invoice, the newest allocations first, of one payment when it is given. */
  lower(invoiceId: string, amount: number, paymentId?: string) {
    const invoice = this.invoice(invoiceId);
    let left = amount;
    const newestFirst = invoice.allocations
      .filter((allocation) => (paymentId ? allocation.paymentId === paymentId : this.counting(allocation.paymentId)))
      .sort((a, b) => b.seq - a.seq);
    for (const allocation of newestFirst) {
      if (left <= 0) break;
      const taken = Math.min(allocation.amount, left);
      invoice.allocations.splice(invoice.allocations.indexOf(allocation), 1);
      if (taken < allocation.amount) this.allocate(allocation.paymentId, invoiceId, allocation.amount - taken);
      left -= taken;
    }
    if (left > 0) throw new Error(`model: the invoice ${invoiceId} has ${left} less money than is taken off`);
  }

  creditNote(invoiceId: string, amount: number) {
    const invoice = this.invoice(invoiceId);
    invoice.creditNotes += amount;
    const over = this.moneyOn(invoice) - (invoice.total - this.credited(invoice));
    if (over > 0) this.lower(invoiceId, over);
  }

  settle(refund: ModelRefund) {
    const payment = this.payments.find((candidate) => candidate.refunds.includes(refund))!;
    refund.state = "settled";
    if (refund.invoiceId && refund.creditNote) this.creditNote(refund.invoiceId, refund.amount);
    if (!["disputed", "charged_back"].includes(payment.status)) payment.status = this.settled(payment) >= payment.captured ? "refunded" : "partially_refunded";
  }

  fail(refund: ModelRefund) {
    const payment = this.payments.find((candidate) => candidate.refunds.includes(refund))!;
    refund.state = "failed";
    if (!refund.invoiceId) return;
    const invoice = this.invoice(refund.invoiceId);
    this.refresh();
    const back = Math.min(refund.amount, this.balance(invoice));
    if (back > 0 && PAYABLE.includes(invoice.status) && COUNTING.includes(payment.status)) this.allocate(payment.id, invoice.id, back);
  }

  /** A deposit that a final invoice subtracts gets no credit note (deposit_billed). */
  billed = (invoice: ModelInvoice) => invoice.kind === "deposit" && this.orders.some((order) => order.depositId === invoice.id && order.finalIssued);

  /** The final invoice subtracts the deposit: its total less what was credited, or only what was paid once written off. */
  finalTotal(order: ModelOrder) {
    const deposit = this.invoice(order.depositId);
    const left = deposit.status === "uncollectible" ? this.moneyOn(deposit) : deposit.total - this.credited(deposit);
    return order.total - Math.min(Math.max(left, 0), order.total);
  }

  takeBack(payment: ModelPayment) {
    for (const invoice of this.invoices) invoice.allocations = invoice.allocations.filter((allocation) => allocation.paymentId !== payment.id);
  }
}

type Errors = { code: string; reason: string | null }[];
const ok = (errors: Errors, what: string) => {
  if (errors.length > 0) throw new Error(`${what} was refused, the model expected it to pass: ${JSON.stringify(errors)}`);
};
const refusedAs = (errors: Errors, reason: string, what: string) => {
  if (!errors.some((error) => error.reason === reason)) throw new Error(`${what} should be refused with ${reason}, got ${JSON.stringify(errors)}`);
};

/** The provider sends the message; then the worker handles what was stored. */
async function deliver(message: FakeMessage) {
  const answer = await receiveProviderMessage(new Request(HOOK_URL, { method: "POST", body: message.body, headers: message.headers }));
  if (answer.status !== 200) throw new Error(`The hook answered ${answer.status}`);
  const stored = await owner.inboundEvent.findMany({ where: { tenantId: company.id, providerEventId: message.id } });
  for (const row of stored) {
    for (const event of await owner.outboxEvent.findMany({ where: { eventType: PROVIDER_MESSAGE_RECEIVED, entityId: row.id } })) {
      const domain: DomainEvent = { id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: {} };
      await handleProviderMessage(domain);
    }
  }
}

const requested = (refundId: string): DomainEvent => ({ id: newId(), type: REFUND_REQUESTED, tenantId: company.id, occurredAt: new Date(), entity: { type: "refund", id: refundId }, data: {} });

/**
 * Rules that hold whatever the model says, from the rows alone: the money of a received payment on invoices and given
 * back never passes what was taken, and every balance stays between zero and the total of its invoice.
 */
async function rowChecks(customerId: string): Promise<string[]> {
  const problems: string[] = [];
  const payments = await owner.payment.findMany({ where: { customerId }, select: { id: true, status: true, capturedAmount: true } });
  for (const payment of payments) {
    const allocated = (await owner.paymentAllocation.aggregate({ where: { paymentId: payment.id, reversedAt: null }, _sum: { amount: true } }))._sum.amount ?? BigInt(0);
    const given = (await owner.refund.aggregate({ where: { paymentId: payment.id, failedAt: null }, _sum: { amount: true } }))._sum.amount ?? BigInt(0);
    if (COUNTING.includes(payment.status) && allocated + given > payment.capturedAmount)
      problems.push(`rows: payment ${payment.id} has ${allocated} on invoices and ${given} given back of ${payment.capturedAmount}`);
    if (!COUNTING.includes(payment.status) && allocated > BigInt(0)) problems.push(`rows: payment ${payment.id} is ${payment.status} and still has ${allocated} on invoices`);
  }
  for (const invoice of await owner.invoice.findMany({ where: { customerId, status: { in: ISSUED } }, select: { id: true, balance: true, total: true } }))
    if (invoice.balance < BigInt(0) || invoice.balance > invoice.total) problems.push(`rows: invoice ${invoice.id} has the balance ${invoice.balance} of the total ${invoice.total}`);
  return problems;
}

/** Compares the database and the credit of the customer with the model, after the checks of the rows alone. */
async function compare(model: Model, customerId: string) {
  const problems: string[] = await rowChecks(customerId);
  const ids = model.invoices.map((invoice) => invoice.id);
  const invoices = await owner.invoice.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, balance: true } });
  const allocations = await owner.paymentAllocation.findMany({ where: { invoiceId: { in: ids }, reversedAt: null }, select: { invoiceId: true, paymentId: true, amount: true } });
  for (const expected of model.invoices) {
    const row = invoices.find((invoice) => invoice.id === expected.id)!;
    const name = `invoice ${model.invoices.indexOf(expected)}`;
    if (row.status !== expected.status) problems.push(`${name}: status ${row.status}, model ${expected.status}`);
    if (Number(row.balance) !== model.balance(expected)) problems.push(`${name}: balance ${row.balance}, model ${model.balance(expected)}`);
    for (const payment of model.payments) {
      const stored = allocations.filter((allocation) => allocation.invoiceId === expected.id && allocation.paymentId === payment.id).reduce((sum, allocation) => sum + Number(allocation.amount), 0);
      if (stored !== model.onInvoice(payment.id, expected.id)) problems.push(`${name}: payment ${model.payments.indexOf(payment)} has ${stored} on it, model ${model.onInvoice(payment.id, expected.id)}`);
    }
    if (allocations.some((allocation) => allocation.amount <= BigInt(0))) problems.push(`${name}: an allocation is not above zero`);
  }
  const payments = await owner.payment.findMany({ where: { id: { in: model.payments.map((payment) => payment.id) } }, select: { id: true, status: true } });
  const refunds = await owner.refund.findMany({ where: { paymentId: { in: model.payments.map((payment) => payment.id) } }, select: { id: true, settledAt: true, failedAt: true } });
  for (const expected of model.payments) {
    const name = `payment ${model.payments.indexOf(expected)}`;
    const row = payments.find((payment) => payment.id === expected.id)!;
    if (row.status !== expected.status) problems.push(`${name}: status ${row.status}, model ${expected.status}`);
    // Never more is on invoices or given back than was taken.
    if (COUNTING.includes(expected.status) && model.unallocated(expected) < 0) problems.push(`${name}: unallocated ${model.unallocated(expected)} below zero`);
    for (const refund of expected.refunds) {
      const stored = refunds.find((candidate) => candidate.id === refund.id);
      const state = !stored ? "missing" : stored.failedAt ? "failed" : stored.settledAt ? "settled" : "pending";
      if (state !== refund.state) problems.push(`${name}: refund ${expected.refunds.indexOf(refund)} is ${state}, model ${refund.state}`);
    }
  }
  if (refunds.length !== model.refunds().length) problems.push(`${refunds.length} refunds stored, model ${model.refunds().length}`);
  const credit = Number((await run(CREDIT_READ, { id: customerId })).data!.customer.credit.amount);
  if (credit !== model.credit()) problems.push(`credit of the customer ${credit}, model ${model.credit()}`);
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

/** One random sequence of steps for a new customer. Each step is written to `steps` before it runs. */
async function sequence(seed: number, steps: string[]) {
  // A new fake for each sequence: no answer left in its queue by an earlier sequence changes this one.
  provider = createFakePaymentProvider();
  setPaymentProvider(provider);
  const random = generator(seed);
  const model = new Model();
  const customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: `Seq ${seed}` } })).data!
    .customerSave.customer.id as string;
  const invoiceName = (id: string) => `invoice ${model.invoices.findIndex((invoice) => invoice.id === id)}`;
  const paymentName = (id: string) => `payment ${model.payments.findIndex((payment) => payment.id === id)}`;
  const note = (text: string) => steps.push(`${steps.length + 1}. ${text}`);

  async function newInvoice() {
    const total = random.int(10, 200) * 100;
    note(`invoice ${model.invoices.length} of ${total}, issued`);
    const saved = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(total) }] } });
    ok(saved.data!.invoiceSave.errors, "saving the invoice");
    const id = saved.data!.invoiceSave.invoice.id as string;
    ok((await run(ISSUE, { id })).data!.invoiceIssue.errors, "issuing the invoice");
    model.invoices.push({ id, kind: "standalone", orderId: null, total, creditNotes: 0, status: "open", allocations: [] });
  }

  /** An order of the one service with a deposit invoice below its total, issued. */
  async function deposit() {
    const quantity = random.int(1, MAX_QUANTITY);
    const created = await run(ORDER_CREATE, { input: { customerId, locationId, name: "Deck", lines: [{ catalogItemId: serviceId, quantity: String(quantity), fulfilment: "APPOINTMENT" }] } });
    ok(created.data!.orderCreate.errors, "the order");
    const order = created.data!.orderCreate.salesOrder;
    const orderTotal = Number(order.total.amount);
    const amount = random.int(1, orderTotal / 100 - 1) * 100;
    note(`order ${model.orders.length} of ${orderTotal} with deposit invoice ${model.invoices.length} of ${amount}, issued`);
    const saved = await run(SAVE, { input: { customerId, orderId: order.id, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(amount) }] } });
    ok(saved.data!.invoiceSave.errors, "saving the deposit");
    const id = saved.data!.invoiceSave.invoice.id as string;
    ok((await run(ISSUE, { id })).data!.invoiceIssue.errors, "issuing the deposit");
    model.invoices.push({ id, kind: "deposit", orderId: order.id, total: amount, creditNotes: 0, status: "open", allocations: [] });
    model.orders.push({ id: order.id, total: orderTotal, lineId: order.lines[0].id, depositId: id, finalIssued: false });
  }

  /** The final invoice of an order, which subtracts its deposit. Confirming needs a planned visit, so it is set. */
  async function finalInvoice() {
    const waiting = model.orders.filter((order) => !order.finalIssued);
    if (waiting.length === 0) return deposit();
    const order = random.pick(waiting);
    const total = model.finalTotal(order);
    note(`final invoice ${model.invoices.length} of order ${model.orders.indexOf(order)}, issued, model total ${total}`);
    await owner.salesOrder.update({ where: { id: order.id }, data: { status: "confirmed" } });
    const draft = await run(SAVE, { input: { customerId, orderId: order.id, kind: "FINAL", lines: [{ orderLineId: order.lineId, quantity: String(order.total / SERVICE_PRICE) }] } });
    ok(draft.data!.invoiceSave.errors, "saving the final invoice");
    const id = draft.data!.invoiceSave.invoice.id as string;
    const issued = (await run(ISSUED_READ, { id })).data!.invoiceIssue;
    ok(issued.errors, "issuing the final invoice");
    if (Number(issued.invoice.total.amount) !== total) throw new Error(`The final invoice has the total ${issued.invoice.total.amount}, the model ${total}`);
    model.invoices.push({ id, kind: "final", orderId: order.id, total, creditNotes: 0, status: "open", allocations: [] });
    order.finalIssued = true;
  }

  async function cash() {
    const open = model.invoices.filter((invoice) => PAYABLE.includes(invoice.status) && model.balance(invoice) > 0);
    if (open.length === 0) return newInvoice();
    const chosen = random.chance(0.3) && open.length > 1 ? open.slice(0, 2) : [random.pick(open)];
    const tooMuch = random.chance(0.1);
    const allocations = chosen.map((invoice, index) => {
      const balance = model.balance(invoice);
      return { invoice, amount: tooMuch && index === 0 ? balance + 1 : random.chance(0.5) ? balance : random.int(1, balance) };
    });
    const amount = allocations.reduce((sum, entry) => sum + entry.amount, 0);
    note(`cash payment ${model.payments.length} of ${amount}: ${allocations.map((entry) => `${entry.amount} on ${invoiceName(entry.invoice.id)}`).join(", ")}`);
    const answer = await run(RECORD, {
      input: { customerId, method: "CASH", amount: usd(amount), allocations: allocations.map((entry) => ({ invoiceId: entry.invoice.id, amount: usd(entry.amount) })) },
    });
    const errors = answer.data!.paymentRecordOffline.errors as Errors;
    if (tooMuch) return refusedAs(errors, "amount_too_high", "a payment above the balance");
    ok(errors, "the cash payment");
    const id = answer.data!.paymentRecordOffline.payment.id as string;
    model.payments.push({ id, method: "cash", ref: null, captured: amount, status: "succeeded", refunds: [], dispute: null });
    for (const entry of allocations) model.allocate(id, entry.invoice.id, entry.amount);
  }

  /** A card payment that the provider took. The checkout writes it on no invoice; it is put on invoices as credit. */
  async function card() {
    const amount = random.int(5, 150) * 100;
    note(`card payment ${model.payments.length} of ${amount}, as credit`);
    const id = newId();
    const ref = `pi_${newId()}`;
    await owner.payment.create({
      data: {
        id,
        tenantId: company.id,
        customerId,
        method: "card",
        status: "succeeded",
        amount: BigInt(amount),
        capturedAmount: BigInt(amount),
        currency: "USD",
        receivedOn: new Date(new Date().toISOString().slice(0, 10)),
        provider: "fake",
        providerRef: ref,
        providerAccountRef: account,
        idempotencyKey: id,
      },
    });
    await owner.stateTransition.create({
      data: { id: newId(), tenantId: company.id, entityType: "payment", entityId: id, event: "created", toState: "succeeded", actorType: "system", eventId: newId(), occurredAt: new Date() },
    });
    provider.charge(ref, BigInt(amount));
    model.payments.push({ id, method: "card", ref, captured: amount, status: "succeeded", refunds: [], dispute: null });
  }

  async function allocate() {
    const withCredit = model.payments.filter((payment) => COUNTING.includes(payment.status) && model.unallocated(payment) > 0);
    const open = model.invoices.filter((invoice) => PAYABLE.includes(invoice.status) && model.balance(invoice) > 0);
    if (withCredit.length === 0) return card();
    if (open.length === 0) return newInvoice();
    const payment = random.pick(withCredit);
    const invoice = random.pick(open);
    const most = Math.min(model.unallocated(payment), model.balance(invoice));
    const tooMuch = random.chance(0.1);
    const amount = tooMuch ? most + 1 : random.chance(0.5) ? most : random.int(1, most);
    note(`credit ${amount} of ${paymentName(payment.id)} on ${invoiceName(invoice.id)}`);
    const errors = (await run(ALLOCATE, { id: payment.id, allocations: [{ invoiceId: invoice.id, amount: usd(amount) }] })).data!.paymentAllocate.errors as Errors;
    if (tooMuch) return refusedAs(errors, model.balance(invoice) < amount ? "amount_too_high" : "more_than_left", "credit above what is left");
    ok(errors, "putting credit on the invoice");
    model.allocate(payment.id, invoice.id, amount);
  }

  async function creditNote() {
    const issued = model.invoices.filter((invoice) => ISSUED.includes(invoice.status) && invoice.total - model.credited(invoice) > 0);
    if (issued.length === 0) return newInvoice();
    const invoice = random.pick(issued);
    const left = invoice.total - model.credited(invoice);
    const tooMuch = random.chance(0.1);
    const amount = tooMuch ? left + 1 : random.chance(0.3) ? left : random.int(1, left);
    note(`credit note of ${amount} on ${invoiceName(invoice.id)}`);
    const errors = (await run(CREDIT, { invoiceId: invoice.id, amount: usd(amount), reason: "Price agreed again" })).data!.creditNoteIssue.errors as Errors;
    if (model.billed(invoice)) return refusedAs(errors, "deposit_billed", "a credit note on a deposit that the final invoice subtracts");
    if (tooMuch) return refusedAs(errors, "more_than_left", "a credit note above the total");
    ok(errors, "the credit note");
    model.creditNote(invoice.id, amount);
  }

  async function refund() {
    const refundable = model.payments.filter((payment) => REFUNDABLE.includes(payment.status) && payment.captured - model.given(payment) > 0);
    if (refundable.length === 0) return random.chance(0.5) ? cash() : card();
    const payment = random.pick(refundable);
    const credit = Math.max(model.unallocated(payment), 0);
    const onInvoices = model.invoices.filter((invoice) => model.onInvoice(payment.id, invoice.id) > 0);
    // The money comes from credit first, then from one invoice: the chosen one, or the only one.
    const from = onInvoices.length > 0 ? random.pick(onInvoices) : null;
    const most = credit + (from ? model.onInvoice(payment.id, from.id) : 0);
    if (most <= 0) return;
    const amount = random.chance(0.4) ? most : random.int(1, most);
    const wantsNote = random.chance(0.4);
    const rest = amount - Math.min(amount, credit);
    const name = rest > 0 && (onInvoices.length > 1 || random.chance(0.5)) ? from!.id : null;
    // Most card refunds wait for the provider, so disputes and credit notes come while they wait.
    const answers = ["succeeded", "pending", "pending", "failed"] as const;
    const outcomes = payment.method === "card" ? [random.pick(answers), random.pick(answers)] : [];
    note(
      `refund of ${amount} of ${paymentName(payment.id)} (${payment.method})${wantsNote ? " with a credit note" : ""}${rest > 0 ? `, ${rest} from ${invoiceName(from!.id)}${name ? " named" : ""}` : ""}${outcomes.length ? `, provider answers ${outcomes.join(" then ")}` : ""}`,
    );
    const before = new Set((await owner.refund.findMany({ where: { paymentId: payment.id }, select: { id: true } })).map((row) => row.id));
    const errors = (await run(REFUND, { id: payment.id, amount: usd(amount), reason: "Customer was not happy", creditNote: wantsNote, invoiceId: name })).data!.paymentRefund.errors as Errors;
    if (rest > 0 && wantsNote && model.billed(from!)) return refusedAs(errors, "deposit_billed", "a refund with a credit note from a deposit that the final invoice subtracts");
    ok(errors, "the refund");
    const made = (await owner.refund.findMany({ where: { paymentId: payment.id }, select: { id: true, amount: true, invoiceId: true, creditNoteWanted: true } })).filter(
      (row) => !before.has(row.id),
    );
    const parts = [
      { amount: Math.min(amount, credit), invoiceId: null as string | null, creditNote: false },
      { amount: rest, invoiceId: rest > 0 ? from!.id : null, creditNote: wantsNote },
    ].filter((part) => part.amount > 0);
    if (made.length !== parts.length) throw new Error(`The refund made ${made.length} refunds, the model ${parts.length}`);
    // Each part of the model is the stored refund with its invoice and amount, whatever order the ids have.
    const refunds = parts.map((part): ModelRefund => {
      const row = made.find((candidate) => candidate.invoiceId === part.invoiceId && Number(candidate.amount) === part.amount && candidate.creditNoteWanted === part.creditNote);
      if (!row) throw new Error(`No refund of ${part.amount} ${part.invoiceId ? `from ${invoiceName(part.invoiceId)}` : "from credit"} was stored`);
      return { ...part, id: row.id, state: "pending", providerRef: null };
    });
    for (const part of refunds) {
      payment.refunds.push(part);
      if (part.invoiceId) model.lower(part.invoiceId, part.amount, payment.id);
      if (payment.method === "cash") model.settle(part);
    }
    if (payment.method === "card")
      for (const [index, part] of refunds.entries()) {
        const outcome = outcomes[index];
        if (outcome !== "succeeded") provider.next(outcome);
        await sendRefund(requested(part.id));
        part.providerRef = (await owner.refund.findUniqueOrThrow({ where: { id: part.id } })).providerRef;
        if (outcome === "succeeded") model.settle(part);
        if (outcome === "failed") model.fail(part);
      }
  }

  async function finishRefund() {
    const waiting = model.refunds().filter((candidate) => candidate.state === "pending" && candidate.providerRef);
    if (waiting.length === 0) return refund();
    const chosen = random.pick(waiting);
    const status = random.chance(0.7) ? "succeeded" : "failed";
    const payment = model.payments.find((candidate) => candidate.refunds.includes(chosen))!;
    note(`refund ${payment.refunds.indexOf(chosen)} of ${paymentName(payment.id)} ${status} at the provider`);
    await deliver(provider.finishRefund(chosen.providerRef!, status, account));
    if (status === "succeeded") model.settle(chosen);
    else model.fail(chosen);
  }

  async function writeOff() {
    const unpaid = model.invoices.filter((invoice) => ["open", "partially_paid"].includes(invoice.status));
    if (unpaid.length === 0) return newInvoice();
    const invoice = random.pick(unpaid);
    note(`write off ${invoiceName(invoice.id)}`);
    ok((await run(WRITE_OFF, { id: invoice.id, reason: "Customer moved away" })).data!.invoiceWriteOff.errors, "the write-off");
    invoice.status = "uncollectible";
  }

  async function dispute() {
    const open = model.payments.filter((payment) => payment.dispute?.state === "open");
    const card = model.payments.filter((payment) => payment.method === "card" && !payment.dispute && REFUNDABLE.includes(payment.status));
    if (open.length > 0 && (card.length === 0 || random.chance(0.6))) {
      const payment = random.pick(open);
      const outcome = random.chance(0.5) ? "won" : "lost";
      note(`dispute of ${paymentName(payment.id)} ${outcome}`);
      await deliver(provider.endDispute(payment.dispute!.ref, outcome, account));
      payment.dispute!.state = outcome;
      if (outcome === "lost") {
        payment.status = "charged_back";
        model.takeBack(payment);
      } else {
        const settled = model.settled(payment);
        payment.status = settled === 0 ? "succeeded" : settled >= payment.captured ? "refunded" : "partially_refunded";
      }
      return;
    }
    if (card.length === 0) return allocate();
    const payment = random.pick(card);
    const amount = payment.captured - model.settled(payment);
    note(`dispute of ${amount} of ${paymentName(payment.id)} opened`);
    const message = provider.openDispute({ paymentRef: payment.ref!, amount: BigInt(amount), reason: "fraudulent", dueAt: null }, account);
    await deliver(message);
    payment.dispute = { ref: message.ref, state: "open" };
    payment.status = "disputed";
  }

  async function returned() {
    const cash = model.payments.filter((payment) => payment.method === "cash" && payment.status === "succeeded");
    if (cash.length === 0) return cashOrCard();
    const payment = random.pick(cash);
    note(`${paymentName(payment.id)} returned by the bank`);
    ok((await run(RETURNED, { id: payment.id, reason: "Check bounced" })).data!.paymentReturned.errors, "the returned payment");
    payment.status = "failed";
    model.takeBack(payment);
  }

  const cashOrCard = () => (random.chance(0.5) ? cash() : card());

  const STEPS: [number, () => Promise<unknown>][] = [
    [3, newInvoice],
    [2, deposit],
    [2, finalInvoice],
    [4, cash],
    [2, card],
    [4, allocate],
    [3, creditNote],
    [5, refund],
    [3, finishRefund],
    [1, writeOff],
    [4, dispute],
    [1, returned],
  ];
  const weight = STEPS.reduce((sum, [w]) => sum + w, 0);
  const count = random.int(MIN_STEPS, MAX_STEPS);
  await newInvoice();
  for (let index = 0; index < count; index++) {
    let roll = random.int(1, weight);
    const step = STEPS.find(([w]) => (roll -= w) <= 0)![1];
    await step();
    model.refresh();
    await compare(model, customerId);
  }
}

describe(`${SEQUENCES} random sequences of money steps from seed ${FIRST_SEED}`, () => {
  for (let index = 0; index < SEQUENCES; index++) {
    const seed = FIRST_SEED + index;
    it(`seed ${seed}`, { timeout: SEQUENCE_MS }, async () => {
      const steps: string[] = [];
      if (index % SEQUENCES_PER_COMPANY === 0) await newCompany();
      try {
        await sequence(seed, steps);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Sequence of seed ${seed} failed at step ${steps.length}.\nRun it alone: SEQUENCE_SEED=${seed} SEQUENCES=1 npx vitest run --project unit src/modules/finance/sequences.test.ts\nSteps:\n${steps.join("\n")}\n\n${message}`,
          { cause: error },
        );
      }
    });
  }
});
