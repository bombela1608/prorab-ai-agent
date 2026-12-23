import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { clean, CLEANING_BATCH, HANDLED_KEPT_MS } from "@/platform/cleaning";
import { log } from "@/platform/log";
import { createFakePaymentProvider, setPaymentProvider, type FakeMessage, type FakePaymentProvider } from "@/platform/payments";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { handleProviderMessage, PAYMENT_MESSAGE_SOURCE, PROVIDER_MESSAGE_RECEIVED, receiveProviderMessage } from "./provider-messages";
import { REFUND_REQUESTED, sendRefund } from "./refunds";

// PILOT-B5: the messages of the payment provider at /hooks/stripe, with the fake provider only. The route checks the
// signature and stores each message once; the worker reads the current state from the provider and applies it.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const HOOK_URL = "https://app.example.test/hooks/stripe";
const DUE = new Date("2027-01-20T23:59:59Z");

const SAVE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }";
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }";
const INVOICE_READ = "query($id: ID!) { invoice(id: $id) { status balance { amount } } }";
const PAYMENT_READ = "query($id: ID!) { payment(id: $id) { status refunded { amount } unallocated { amount } allocations { amount { amount } } } }";
const REFUND = `mutation($id: ID!, $amount: MoneyInput!, $reason: String!, $creditNote: Boolean!) {
  paymentRefund(id: $id, amount: $amount, reason: $reason, creditNote: $creditNote) { errors { code reason } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let customerId: string;
let account: string;
let provider: FakePaymentProvider;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

afterAll(async () => {
  setPaymentProvider(null);
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Pia Provider");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Dee Spute" } })).data!
    .customerSave.customer.id;
  // stripeConnect comes with the adapter; the connection of the company is written here.
  account = `acct_${newId()}`;
  const stripe = await owner.integrationProvider.findUniqueOrThrow({ where: { key: PAYMENT_MESSAGE_SOURCE } });
  await owner.integrationConnection.create({ data: { id: newId(), tenantId: company.id, providerId: stripe.id, status: "connected", externalAccountId: account } });
});

beforeEach(() => {
  provider = createFakePaymentProvider();
  setPaymentProvider(provider);
});

async function issuedInvoice(price: number): Promise<string> {
  const saved = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(price) }] } });
  const id = saved.data!.invoiceSave.invoice.id as string;
  expect((await run(ISSUE, { id })).data!.invoiceIssue.errors).toEqual([]);
  return id;
}

/** A card payment that the provider took, on this invoice. The checkout comes later, so the row is written here. */
async function cardPayment(invoiceId: string, amount: number): Promise<{ id: string; ref: string }> {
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
  await owner.paymentAllocation.create({ data: { id: newId(), tenantId: company.id, paymentId: id, invoiceId, amount: BigInt(amount) } });
  await owner.invoice.update({ where: { id: invoiceId }, data: { status: "paid", balance: BigInt(0) } });
  provider.charge(ref, BigInt(amount));
  return { id, ref };
}

/** A card refund without a credit note that the provider answers with `pending`. Returns its id at the provider. */
async function pendingRefund(paymentId: string, amount: number): Promise<string> {
  const answer = await run(REFUND, { id: paymentId, amount: usd(amount), reason: "Customer was not happy", creditNote: false });
  expect(answer.data!.paymentRefund.errors).toEqual([]);
  const rows = await owner.refund.findMany({ where: { paymentId, providerRef: null, failedAt: null, settledAt: null } });
  provider.next("pending");
  await sendRefund({ id: newId(), type: REFUND_REQUESTED, tenantId: company.id, occurredAt: new Date(), entity: { type: "refund", id: rows[0].id }, data: {} });
  return (await owner.refund.findUniqueOrThrow({ where: { id: rows[0].id } })).providerRef!;
}

// The route of /hooks/stripe only hands the request to receiveProviderMessage.
const post = (body: string, headers: Headers) => receiveProviderMessage(new Request(HOOK_URL, { method: "POST", body, headers }));

/** The provider sends the message; then the worker handles what was stored. */
async function deliver(message: FakeMessage): Promise<number> {
  const answer = await post(message.body, message.headers);
  expect(answer.status).toBe(200);
  const stored = await owner.inboundEvent.findMany({ where: { tenantId: company.id, providerEventId: message.id } });
  for (const row of stored) {
    const events = await owner.outboxEvent.findMany({ where: { eventType: PROVIDER_MESSAGE_RECEIVED, entityId: row.id } });
    for (const event of events) {
      const domain: DomainEvent = { id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: {} };
      await handleProviderMessage(domain);
    }
  }
  return stored.length;
}

const invoice = async (id: string) => (await run(INVOICE_READ, { id })).data!.invoice;
const payment = async (id: string) => (await run(PAYMENT_READ, { id })).data!.payment;
const customerCredit = async () => Number((await run("query($id: ID!) { customer(id: $id) { credit { amount } } }", { id: customerId })).data!.customer.credit.amount);
const history = async (id: string) =>
  (await owner.stateTransition.findMany({ where: { entityId: id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }], select: { event: true } })).map((row) => row.event);

describe("/hooks/stripe", () => {
  it("refuses a message without a valid signature and stores nothing", async () => {
    const before = await owner.inboundEvent.count({ where: { tenantId: company.id } });
    const message = provider.endDispute(provider.openDispute({ paymentRef: "pi_none", amount: BigInt(100), reason: "fraudulent", dueAt: null }, account).ref, "won", account);
    // Another body under the signature, no signature, a key of another fake, and a signature older than 5 minutes.
    expect((await post(message.body.replace("won", "lost").replace("closed", "created"), message.headers)).status).toBe(401);
    expect((await post(message.body, new Headers())).status).toBe(401);
    expect((await post(message.body, createFakePaymentProvider().sign(message.body))).status).toBe(401);
    expect((await post(message.body, provider.sign(message.body, new Date(Date.now() - 6 * 60_000)))).status).toBe(401);
    expect(await owner.inboundEvent.count({ where: { tenantId: company.id } })).toBe(before);
  });

  it("stores a message once however often it comes, and drops one of an account that no company has", async () => {
    const message = provider.openDispute({ paymentRef: "pi_none", amount: BigInt(100), reason: "fraudulent", dueAt: null }, account);
    await Promise.all([post(message.body, message.headers), post(message.body, message.headers)]);
    expect((await post(message.body, message.headers)).status).toBe(200);
    const stored = await owner.inboundEvent.findMany({ where: { tenantId: company.id, providerEventId: message.id } });
    expect(stored).toHaveLength(1);
    expect(await owner.outboxEvent.count({ where: { eventType: PROVIDER_MESSAGE_RECEIVED, entityId: stored[0].id } })).toBe(1);

    const stranger = provider.openDispute({ paymentRef: "pi_none", amount: BigInt(100), reason: "fraudulent", dueAt: null }, "acct_nobody");
    const answer = await post(stranger.body, stranger.headers);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ received: true });
    expect(await owner.inboundEvent.count({ where: { providerEventId: stranger.id } })).toBe(0);
  });
});

describe("stored messages", () => {
  it("stay 30 days after they were handled, and a message not handled stays", async () => {
    const now = new Date();
    const at = (ms: number) => new Date(now.getTime() - ms);
    const DAY = 24 * 60 * 60_000;
    const row = (processedAt: Date | null) => ({ id: newId(), tenantId: company.id, source: PAYMENT_MESSAGE_SOURCE, providerEventId: `evt_${newId()}`, payload: {}, processedAt, createdAt: at(HANDLED_KEPT_MS + DAY) });
    const [old, recent, waiting] = [row(at(HANDLED_KEPT_MS + DAY)), row(at(HANDLED_KEPT_MS - DAY)), row(null)];
    await owner.inboundEvent.createMany({ data: [old, recent, waiting] });
    await clean(now, CLEANING_BATCH, { tenantIds: [company.id] });
    const left = await owner.inboundEvent.findMany({ where: { id: { in: [old.id, recent.id, waiting.id] } }, select: { id: true } });
    expect(left.map((entry) => entry.id).sort()).toEqual([recent.id, waiting.id].sort());
  });
});

describe("refunds that wait for the provider", () => {
  it("settle by its message: only then the invoice opens, and the same message again changes nothing", async () => {
    const invoiceId = await issuedInvoice(8_000);
    const card = await cardPayment(invoiceId, 8_000);
    const ref = await pendingRefund(card.id, 3_000);
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });

    const message = provider.finishRefund(ref, "succeeded", account);
    await deliver(message);
    expect(await payment(card.id)).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: "3000" } });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "3000" } });
    expect((await owner.inboundEvent.findFirstOrThrow({ where: { providerEventId: message.id } })).processedAt).not.toBeNull();

    await deliver(message);
    await deliver(provider.finishRefund(ref, "succeeded", account));
    expect(await owner.refund.count({ where: { paymentId: card.id, settledAt: { not: null } } })).toBe(1);
    expect(await history(card.id)).toEqual(["created", "refund_settled"]);
  });

  it("fail by its message: the money goes back on the invoice", async () => {
    const invoiceId = await issuedInvoice(5_000);
    const card = await cardPayment(invoiceId, 5_000);
    const ref = await pendingRefund(card.id, 5_000);
    await deliver(provider.finishRefund(ref, "failed", account));
    expect(await payment(card.id)).toMatchObject({ status: "SUCCEEDED", refunded: { amount: "0" }, allocations: [{ amount: { amount: "5000" } }] });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    expect(await owner.refund.count({ where: { paymentId: card.id, failedAt: { not: null } } })).toBe(1);
  });
});

describe("disputes", () => {
  it("store the reason and the last day, and a won dispute gives the payment back its status", async () => {
    const invoiceId = await issuedInvoice(4_000);
    const card = await cardPayment(invoiceId, 4_000);
    const dispute = provider.openDispute({ paymentRef: card.ref, amount: BigInt(4_000), reason: "product_not_received", dueAt: DUE }, account);
    await deliver(dispute);
    expect(await payment(card.id)).toMatchObject({ status: "DISPUTED" });
    expect(await owner.payment.findUniqueOrThrow({ where: { id: card.id } })).toMatchObject({ disputeReason: "product_not_received", disputeDueAt: DUE });
    // The money stays on the invoice while the dispute is open.
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });

    await deliver(provider.endDispute(dispute.ref, "won", account));
    expect(await payment(card.id)).toMatchObject({ status: "SUCCEEDED" });
    expect(await history(card.id)).toEqual(["created", "dispute_opened", "dispute_won"]);
  });

  it("give the same result when the messages come twice and in any order", async () => {
    const orders = [
      ["closed", "opened"],
      ["opened", "closed", "opened", "closed"],
      ["closed", "closed", "opened"],
    ];
    for (const order of orders) {
      const invoiceId = await issuedInvoice(6_000);
      const card = await cardPayment(invoiceId, 6_000);
      const opened = provider.openDispute({ paymentRef: card.ref, amount: BigInt(6_000), reason: "fraudulent", dueAt: DUE }, account);
      const closed = provider.endDispute(opened.ref, "lost", account);
      for (const name of order) await deliver(name === "opened" ? opened : closed);
      expect(await payment(card.id)).toMatchObject({ status: "CHARGED_BACK", allocations: [] });
      expect(await invoice(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: "6000" } });
      expect(await history(card.id)).toEqual(["created", "dispute_opened", "dispute_lost"]);
    }
  });

  it("lost after a refund settled while it was open take back only the rest, and the customer gets nothing twice", async () => {
    const warn = vi.spyOn(log, "warn");
    const invoiceId = await issuedInvoice(10_000);
    const card = await cardPayment(invoiceId, 10_000);
    const ref = await pendingRefund(card.id, 3_000);
    const dispute = provider.openDispute({ paymentRef: card.ref, amount: BigInt(7_000), reason: "fraudulent", dueAt: DUE }, account);
    await deliver(dispute);
    await deliver(provider.finishRefund(ref, "succeeded", account));
    expect(await payment(card.id)).toMatchObject({ status: "DISPUTED", refunded: { amount: "3000" } });
    expect(await invoice(invoiceId)).toMatchObject({ balance: { amount: "3000" } });

    await deliver(provider.endDispute(dispute.ref, "lost", account));
    // The bank took the 7,000 that was left; with the 3,000 of the refund the customer has 10,000 back and owes 10,000.
    expect(await payment(card.id)).toMatchObject({ status: "CHARGED_BACK", refunded: { amount: "3000" }, allocations: [] });
    expect(await invoice(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: "10000" } });
    expect(await customerCredit()).toBe(0);
    expect(warn).not.toHaveBeenCalledWith("Chargeback larger than what was left of the payment", expect.anything());
    warn.mockRestore();
  });

  it("tell a person when the bank takes back more than was left after a refund", async () => {
    const warn = vi.spyOn(log, "warn");
    const invoiceId = await issuedInvoice(10_000);
    const card = await cardPayment(invoiceId, 10_000);
    const ref = await pendingRefund(card.id, 3_000);
    await deliver(provider.finishRefund(ref, "succeeded", account));
    const dispute = provider.openDispute({ paymentRef: card.ref, amount: BigInt(10_000), reason: "fraudulent", dueAt: DUE }, account);
    await deliver(provider.endDispute(dispute.ref, "lost", account));
    expect(warn).toHaveBeenCalledWith("Chargeback larger than what was left of the payment", expect.objectContaining({ paymentId: card.id, chargeback: "10000", left: "7000" }));
    // Our books take back only what was on the invoice, so the refund is not counted twice.
    expect(await invoice(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: "10000" } });
    expect(await customerCredit()).toBe(0);
    warn.mockRestore();
  });

  it("lost while a refund waits: a refund that settles later tells a person, and its money goes nowhere", async () => {
    const warn = vi.spyOn(log, "warn");
    const invoiceId = await issuedInvoice(5_000);
    const card = await cardPayment(invoiceId, 5_000);
    const ref = await pendingRefund(card.id, 2_000);
    const dispute = provider.openDispute({ paymentRef: card.ref, amount: BigInt(3_000), reason: "fraudulent", dueAt: DUE }, account);
    await deliver(provider.endDispute(dispute.ref, "lost", account));
    expect(await payment(card.id)).toMatchObject({ status: "CHARGED_BACK" });

    await deliver(provider.finishRefund(ref, "succeeded", account));
    expect(await payment(card.id)).toMatchObject({ status: "CHARGED_BACK", refunded: { amount: "2000" } });
    expect(warn).toHaveBeenCalledWith("Refund settled after the payment was charged back", expect.objectContaining({ paymentId: card.id }));
    expect(await invoice(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: "5000" } });
    expect(await customerCredit()).toBe(0);
    warn.mockRestore();
  });
});
