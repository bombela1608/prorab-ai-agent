import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createFakePaymentProvider, setPaymentProvider } from "@/platform/payments";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { REFUND_REQUESTED, sendRefund } from "./refunds";

// PILOT-B5 part 1: refunds, credit notes and write-offs, through the staff GraphQL endpoint as the pages use them.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
/** Two refunds at the same time, each waiting for the lock of the payment. */
const CONCURRENT_TEST_MS = 60_000;

const INVOICE = "id status total { amount } balance { amount } paid { amount } allowedEvents creditNotes { id number amount { amount } tax { amount } reason }";
const PAYMENT = `id version status refunded { amount } unallocated { amount } allocations { amount { amount } invoice { id } } refunds { amount { amount } reason settledAt failedAt invoice { id } creditNote { number } }`;
const SAVE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }";
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }";
const INVOICE_READ = `query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`;
const PAYMENT_READ = `query($id: ID!) { payment(id: $id) { ${PAYMENT} } }`;
const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }";
const RETURNED = "mutation($id: ID!, $reason: String!) { paymentReturned(id: $id, reason: $reason) { errors { code reason } } }";
const REFUND = `mutation($id: ID!, $amount: MoneyInput!, $reason: String!, $creditNote: Boolean!, $invoiceId: ID) {
  paymentRefund(id: $id, amount: $amount, reason: $reason, creditNote: $creditNote, invoiceId: $invoiceId) { payment { ${PAYMENT} } errors { code reason field } } }`;
const CREDIT = `mutation($invoiceId: ID!, $amount: MoneyInput!, $reason: String!) {
  creditNoteIssue(invoiceId: $invoiceId, amount: $amount, reason: $reason) { creditNote { number amount { amount } tax { amount } invoice { ${INVOICE} } } errors { code reason field } } }`;
const WRITE_OFF = `mutation($id: ID!, $reason: String!) { invoiceWriteOff(id: $id, reason: $reason) { invoice { ${INVOICE} } errors { code reason } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let customerId: string;
let founderMembership: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
type Errors = { code: string; reason: string | null; field?: string[] | null }[];

afterAll(async () => {
  setPaymentProvider(null);
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Rita Refund");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  founderMembership = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: founder.userId } })).id;
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Rob Buyer" } })).data!
    .customerSave.customer.id;
});

/** An issued invoice for the customer alone, of one line at this price. */
async function issuedInvoice(price: number): Promise<string> {
  const saved = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(price) }] } });
  expect(saved.data!.invoiceSave.errors).toEqual([]);
  const id = saved.data!.invoiceSave.invoice.id as string;
  expect((await run(ISSUE, { id })).data!.invoiceIssue.errors).toEqual([]);
  return id;
}

/** A cash payment of these amounts on these invoices. */
async function pay(allocations: { invoiceId: string; amount: number }[]): Promise<string> {
  const amount = allocations.reduce((sum, entry) => sum + entry.amount, 0);
  const answer = await run(RECORD, { input: { customerId, method: "CASH", amount: usd(amount), allocations: allocations.map((entry) => ({ invoiceId: entry.invoiceId, amount: usd(entry.amount) })) } });
  expect(answer.data!.paymentRecordOffline.errors).toEqual([]);
  return answer.data!.paymentRecordOffline.payment.id;
}

const customerCredit = async () => Number((await run("query($id: ID!) { customer(id: $id) { credit { amount } } }", { id: customerId })).data!.customer.credit.amount);
const invoice = async (id: string) => (await run(INVOICE_READ, { id })).data!.invoice;
const payment = async (id: string) => (await run(PAYMENT_READ, { id })).data!.payment;

async function refund(id: string, amount: number, extra: { creditNote?: boolean; invoiceId?: string } = {}) {
  const answer = await run(REFUND, { id, amount: usd(amount), reason: "Customer was not happy", creditNote: extra.creditNote ?? false, invoiceId: extra.invoiceId ?? null });
  return answer.data!.paymentRefund as { payment: Record<string, unknown> & { refunds: { amount: { amount: string }; invoice: { id: string } | null; creditNote: { number: string } | null }[] } | null; errors: Errors };
}

async function credit(invoiceId: string, amount: number, reason = "Price agreed again") {
  return (await run(CREDIT, { invoiceId, amount: usd(amount), reason })).data!.creditNoteIssue as { creditNote: Record<string, unknown> | null; errors: Errors };
}

/** A card payment that the provider took, on this invoice. The checkout comes with part 2, so the row is written here. */
async function cardPayment(invoiceId: string, amount: number, providerRef: string): Promise<string> {
  const id = newId();
  const today = new Date().toISOString().slice(0, 10);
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
      receivedOn: new Date(today),
      provider: "fake",
      providerRef,
      idempotencyKey: id,
    },
  });
  // Every record with a status has one `created` in its history, as the checkout will write it.
  await owner.stateTransition.create({
    data: { id: newId(), tenantId: company.id, entityType: "payment", entityId: id, event: "created", toState: "succeeded", actorType: "system", eventId: newId(), occurredAt: new Date() },
  });
  await owner.paymentAllocation.create({ data: { id: newId(), tenantId: company.id, paymentId: id, invoiceId, amount: BigInt(amount) } });
  await owner.invoice.update({ where: { id: invoiceId }, data: { status: "paid", balance: BigInt(0) } });
  return id;
}

const requested = async (paymentId: string) => {
  const rows = await owner.refund.findMany({ where: { paymentId }, orderBy: { createdAt: "asc" } });
  return rows.map((row) => ({ id: newId(), type: REFUND_REQUESTED, tenantId: company.id, occurredAt: new Date(), entity: { type: "refund", id: row.id }, data: {} }));
};

describe("refunds of a recorded payment", () => {
  it("without a credit note settle at once, and the customer owes the amount again", async () => {
    const invoiceId = await issuedInvoice(10_000);
    const paymentId = await pay([{ invoiceId, amount: 10_000 }]);
    const answer = await refund(paymentId, 4_000);
    expect(answer.errors).toEqual([]);
    expect(answer.payment).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: "4000" }, unallocated: { amount: "0" } });
    expect(answer.payment!.refunds).toEqual([{ amount: { amount: "4000" }, reason: "Customer was not happy", settledAt: expect.any(String), failedAt: null, invoice: { id: invoiceId }, creditNote: null }]);
    expect(await invoice(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "4000" }, paid: { amount: "6000" }, creditNotes: [] });

    const rest = await refund(paymentId, 6_000);
    expect(rest.errors).toEqual([]);
    expect(rest.payment).toMatchObject({ status: "REFUNDED", refunded: { amount: "10000" }, allocations: [] });
    expect(await invoice(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: "10000" }, paid: { amount: "0" } });
  });

  it("with a credit note keep the invoice paid, and the credit note has the next number", async () => {
    const invoiceId = await issuedInvoice(10_000);
    const paymentId = await pay([{ invoiceId, amount: 10_000 }]);
    const answer = await refund(paymentId, 2_500, { creditNote: true });
    expect(answer.errors).toEqual([]);
    expect(answer.payment!.refunds[0].creditNote!.number).toMatch(/^CN-\d+$/);
    const shown = await invoice(invoiceId);
    expect(shown).toMatchObject({ status: "PAID", balance: { amount: "0" }, paid: { amount: "7500" } });
    expect(shown.creditNotes).toEqual([expect.objectContaining({ amount: { amount: "2500" }, reason: "Customer was not happy" })]);
  });

  it("give back credit of the customer first, and the rest from the invoice", async () => {
    const invoiceId = await issuedInvoice(10_000);
    const paymentId = await pay([{ invoiceId, amount: 10_000 }]);
    // A credit note on the paid invoice makes 3,000 of the payment credit of the customer.
    expect((await credit(invoiceId, 3_000)).errors).toEqual([]);
    expect(await payment(paymentId)).toMatchObject({ unallocated: { amount: "3000" } });
    expect(await customerCredit()).toBeGreaterThanOrEqual(3_000);
    const before = await customerCredit();
    const answer = await refund(paymentId, 5_000);
    expect(answer.errors).toEqual([]);
    expect(answer.payment!.refunds.map((entry: { amount: { amount: string }; invoice: { id: string } | null }) => [entry.amount.amount, entry.invoice?.id ?? null])).toEqual([
      ["3000", null],
      ["2000", invoiceId],
    ]);
    expect(answer.payment).toMatchObject({ status: "PARTIALLY_REFUNDED", unallocated: { amount: "0" } });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "2000" } });
    expect(await customerCredit()).toBe(before - 3_000);
  });

  it("of a payment on several invoices need the invoice once the credit is not enough", async () => {
    const first = await issuedInvoice(4_000);
    const second = await issuedInvoice(6_000);
    const paymentId = await pay([
      { invoiceId: first, amount: 4_000 },
      { invoiceId: second, amount: 6_000 },
    ]);
    expect((await refund(paymentId, 1_000)).errors).toEqual([{ code: "VALIDATION", reason: "invoice_required", field: ["invoiceId"] }]);
    expect((await refund(paymentId, 5_000, { invoiceId: first })).errors).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["amount"] }]);
    const other = await issuedInvoice(1_000);
    expect((await refund(paymentId, 500, { invoiceId: other })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["invoiceId"] }]);
    expect((await refund(paymentId, 1_000, { invoiceId: second })).errors).toEqual([]);
    expect(await invoice(second)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "1000" } });
    expect(await invoice(first)).toMatchObject({ status: "PAID" });
  });

  it("never give back more than is left, and need a reason", async () => {
    const invoiceId = await issuedInvoice(3_000);
    const paymentId = await pay([{ invoiceId, amount: 3_000 }]);
    expect((await refund(paymentId, 3_001)).errors).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["amount"] }]);
    expect((await refund(paymentId, 0)).errors).toEqual([{ code: "VALIDATION", reason: "not_positive", field: ["amount"] }]);
    const noReason = await run(REFUND, { id: paymentId, amount: usd(100), reason: " ", creditNote: false });
    expect(noReason.data!.paymentRefund.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
  });

  it(
    "at the same time on one payment never give back more than was paid",
    async () => {
      const invoiceId = await issuedInvoice(10_000);
      const paymentId = await pay([{ invoiceId, amount: 10_000 }]);
      const answers = await Promise.all([refund(paymentId, 6_000), refund(paymentId, 6_000)]);
      expect(answers.map((answer) => answer.errors.map((error) => error.reason)).sort()).toEqual([[], ["more_than_left"]]);
      const rows = await owner.refund.findMany({ where: { paymentId } });
      expect(rows.reduce((sum, row) => sum + row.amount, BigInt(0))).toBe(BigInt(6_000));
    },
    CONCURRENT_TEST_MS,
  );

  it("are refused for a payment that was taken back", async () => {
    const invoiceId = await issuedInvoice(2_000);
    const paymentId = await pay([{ invoiceId, amount: 2_000 }]);
    expect((await run(RETURNED, { id: paymentId, reason: "Check bounced" })).data!.paymentReturned.errors).toEqual([]);
    expect((await refund(paymentId, 1_000)).errors).toEqual([{ code: "GUARD_FAILED", reason: "not_refundable", field: null }]);
  });
});

describe("card refunds", () => {
  it("wait for the provider, and a lost answer sent again makes one refund there and one settled row", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    const invoiceId = await issuedInvoice(8_000);
    const paymentId = await cardPayment(invoiceId, 8_000, `pi_${newId()}`);
    const answer = await refund(paymentId, 3_000);
    expect(answer.errors).toEqual([]);
    // The payment counts nothing refunded before the provider confirms it, but the money leaves the invoice at once,
    // so nothing else can take it while the refund waits. The invoice opens only when the provider confirms the refund,
    // so no reminder asks for money that is still on its way back (review of #646).
    expect(answer.payment).toMatchObject({ status: "SUCCEEDED", refunded: { amount: "0" }, unallocated: { amount: "0" }, refunds: [{ settledAt: null, failedAt: null }] });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });

    const [event] = await requested(paymentId);
    // The provider makes the refund, and its answer is lost on the way back.
    provider.next("lost");
    await expect(sendRefund(event)).rejects.toThrow();
    // The event bus delivers it again, here to two workers at once.
    await Promise.all([sendRefund(event), sendRefund(event)]);
    expect(await owner.refund.count({ where: { paymentId, settledAt: { not: null } } })).toBe(1);
    expect(provider.refunds).toHaveLength(1);
    expect(provider.refunds[0].idempotencyKey).toBe((await owner.refund.findFirstOrThrow({ where: { paymentId } })).idempotencyKey);
    expect(await payment(paymentId)).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: "3000" } });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "3000" } });

    // A second part of the same payment is a refund of its own at the provider.
    expect((await refund(paymentId, 5_000)).errors).toEqual([]);
    const events = await requested(paymentId);
    await sendRefund(events[1]);
    expect(provider.refunds.map((entry) => entry.amount)).toEqual([BigInt(3_000), BigInt(5_000)]);
    expect(await payment(paymentId)).toMatchObject({ status: "REFUNDED" });
  });

  it("that fail at the provider change no balance", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    const invoiceId = await issuedInvoice(2_000);
    const paymentId = await cardPayment(invoiceId, 2_000, `pi_${newId()}`);
    expect((await refund(paymentId, 2_000)).errors).toEqual([]);
    provider.next("failed");
    await sendRefund((await requested(paymentId))[0]);
    expect(await payment(paymentId)).toMatchObject({ status: "SUCCEEDED", refunded: { amount: "0" }, refunds: [{ settledAt: null, failedAt: expect.any(String) }] });
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    // The failed refund no longer holds the money: it can be refunded again.
    expect((await refund(paymentId, 2_000)).errors).toEqual([]);
  });

  it("that fail tell those who may refund once, as each chose, without the words of the provider", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    // A member of finance who wants no notices of payments on the page.
    const finance = await createLogin(owner, "Fay Finance");
    const { membershipId } = await addMember(owner, company.id, finance, "finance");
    await owner.notificationPreference.create({ data: { id: newId(), tenantId: company.id, membershipId, topic: "payment_problem", channels: [] } });
    const invoiceId = await issuedInvoice(2_500);
    const paymentId = await cardPayment(invoiceId, 2_500, `pi_${newId()}`);
    expect((await refund(paymentId, 1_000)).errors).toEqual([]);
    const [event] = await requested(paymentId);
    provider.next("failed");
    await sendRefund(event);
    // Delivered again, here to two workers at once: the refund has its answer, and no one is told twice.
    await Promise.all([sendRefund(event), sendRefund(event)]);
    const notices = await owner.notification.findMany({ where: { tenantId: company.id, topic: "payment_problem", subjectId: paymentId } });
    expect(notices.map((row) => [row.recipientId, row.channel]).sort()).toEqual([
      [founderMembership, "email"],
      [founderMembership, "in_app"],
    ].sort());
    expect(notices[0]).toMatchObject({ subjectType: "payment", recipientType: "membership", payload: { number: "$10.00 of $25.00", subjectLabel: "Rob Buyer" } });
    expect(JSON.stringify(notices.map((row) => row.payload))).not.toContain("charge_exceeded");
  });

  it("hold their money off the invoice, so a credit note while they wait cannot free it a second time", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    const invoiceId = await issuedInvoice(10_000);
    const paymentId = await cardPayment(invoiceId, 10_000, `pi_${newId()}`);
    expect((await refund(paymentId, 5_000)).errors).toEqual([]);
    // A credit note of the whole invoice while the refund waits frees only the money still on the invoice.
    expect((await credit(invoiceId, 10_000)).errors).toEqual([]);
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    expect(await payment(paymentId)).toMatchObject({ unallocated: { amount: "5000" }, allocations: [] });
    expect(await customerCredit()).toBe(5_000);

    await sendRefund((await requested(paymentId))[0]);
    expect(await owner.refund.count({ where: { paymentId, settledAt: { not: null } } })).toBe(1);
    expect(await payment(paymentId)).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: "5000" }, unallocated: { amount: "5000" } });
    expect(await customerCredit()).toBe(5_000);
    // Only the credit is left to give back.
    expect((await refund(paymentId, 5_001)).errors).not.toEqual([]);
  });

  it("settle while a dispute of the payment is open, and the payment stays disputed", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    const invoiceId = await issuedInvoice(5_000);
    const paymentId = await cardPayment(invoiceId, 5_000, `pi_${newId()}`);
    expect((await refund(paymentId, 2_000)).errors).toEqual([]);
    // The dispute rows come with the messages of the provider in part 2; here the payment is put into the state.
    await owner.payment.update({ where: { id: paymentId }, data: { status: "disputed" } });
    await sendRefund((await requested(paymentId))[0]);
    expect(await owner.refund.count({ where: { paymentId, settledAt: { not: null } } })).toBe(1);
    expect(await payment(paymentId)).toMatchObject({ status: "DISPUTED", refunded: { amount: "2000" } });
  });

  // Lock order payment → refund → invoice in the worker, payment → invoice in the commands (PILOT-B5): a worker that
  // settles a refund while a person refunds and credits the same invoice never deadlocks.
  it(
    "settle while the same payment and invoice are refunded and credited, without a deadlock",
    async () => {
      const provider = createFakePaymentProvider();
      setPaymentProvider(provider);
      const rounds = 3;
      for (let round = 0; round < rounds; round += 1) {
        const invoiceId = await issuedInvoice(9_000);
        const paymentId = await cardPayment(invoiceId, 9_000, `pi_${newId()}`);
        expect((await refund(paymentId, 3_000, { creditNote: true })).errors).toEqual([]);
        const [event] = await requested(paymentId);
        const [, second, third] = await Promise.all([sendRefund(event), refund(paymentId, 1_000), credit(invoiceId, 1_000)]);
        expect(second.errors).toEqual([]);
        expect(third.errors).toEqual([]);
        expect(await owner.refund.count({ where: { paymentId, settledAt: { not: null } } })).toBe(1);
      }
    },
    CONCURRENT_TEST_MS,
  );

  it("that fail give the money back to the invoice, up to what it still owes", async () => {
    const provider = createFakePaymentProvider();
    setPaymentProvider(provider);
    const invoiceId = await issuedInvoice(6_000);
    const paymentId = await cardPayment(invoiceId, 6_000, `pi_${newId()}`);
    expect((await refund(paymentId, 4_000)).errors).toEqual([]);
    // A credit note lowers what is owed while the refund waits.
    expect((await credit(invoiceId, 1_000)).errors).toEqual([]);
    provider.next("failed");
    await sendRefund((await requested(paymentId))[0]);
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    // What the invoice no longer owes stays with the customer as credit.
    expect(await payment(paymentId)).toMatchObject({ status: "SUCCEEDED", refunded: { amount: "0" }, unallocated: { amount: "1000" } });
  });
});

describe("credit notes", () => {
  it("lower what is owed on an open invoice, which stays open, and cannot go above the total", async () => {
    const invoiceId = await issuedInvoice(10_000);
    const first = await credit(invoiceId, 3_000);
    expect(first.errors).toEqual([]);
    expect(first.creditNote).toMatchObject({ number: expect.stringMatching(/^CN-\d+$/), amount: { amount: "3000" }, tax: { amount: "0" } });
    expect(first.creditNote!.invoice).toMatchObject({ status: "OPEN", balance: { amount: "7000" }, paid: { amount: "0" } });
    expect((await credit(invoiceId, 7_001)).errors).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["amount"] }]);
    expect((await credit(invoiceId, 100, "")).errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
    const rest = await credit(invoiceId, 7_000);
    expect(rest.creditNote!.invoice).toMatchObject({ status: "PAID", balance: { amount: "0" } });
  });

  it("carry tax in the share of the invoice", async () => {
    const invoiceId = await issuedInvoice(10_000);
    // The test company has no tax rate, so the invoice gets 1,000 of its 10,000 as tax here.
    await owner.invoice.update({ where: { id: invoiceId }, data: { taxTotal: BigInt(1_000) } });
    expect((await credit(invoiceId, 3_333)).creditNote).toMatchObject({ tax: { amount: "333" } });
  });

  it("of the whole total carry the whole tax, without a cent lost to rounding each note", async () => {
    const invoiceId = await issuedInvoice(10_000);
    await owner.invoice.update({ where: { id: invoiceId }, data: { taxTotal: BigInt(1_000) } });
    const taxes: string[] = [];
    for (const amount of [3_333, 3_333, 3_334]) taxes.push(((await credit(invoiceId, amount)).creditNote as { tax: { amount: string } }).tax.amount);
    // Each note alone would round to 333, and the three would carry 999.
    expect(taxes).toEqual(["333", "334", "333"]);
  });

  it("are refused for a draft invoice", async () => {
    const saved = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Draft", quantity: "1", unitPrice: usd(500) }] } });
    const answer = await credit(saved.data!.invoiceSave.invoice.id, 100);
    expect(answer.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);
  });
});

describe("writing off", () => {
  it("ends an invoice that will not be paid, and a later payment of the rest still makes it paid", async () => {
    const invoiceId = await issuedInvoice(5_000);
    await pay([{ invoiceId, amount: 1_000 }]);
    expect((await run(WRITE_OFF, { id: invoiceId, reason: "" })).data!.invoiceWriteOff.errors).toEqual([{ code: "GUARD_FAILED", reason: "reason_missing" }]);
    const written = await run(WRITE_OFF, { id: invoiceId, reason: "Customer moved away" });
    expect(written.data!.invoiceWriteOff).toMatchObject({ errors: [], invoice: { status: "UNCOLLECTIBLE", balance: { amount: "4000" }, allowedEvents: [] } });
    expect((await run(WRITE_OFF, { id: invoiceId, reason: "Again" })).data!.invoiceWriteOff.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    await pay([{ invoiceId, amount: 1_500 }]);
    expect(await invoice(invoiceId)).toMatchObject({ status: "UNCOLLECTIBLE", balance: { amount: "2500" } });
    await pay([{ invoiceId, amount: 2_500 }]);
    expect(await invoice(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
  });
});

describe("credit put on invoices", () => {
  const ALLOCATE = `mutation($id: ID!, $allocations: [PaymentAllocationInput!]!) {
    paymentAllocate(id: $id, allocations: $allocations) { payment { ${PAYMENT} } errors { code reason field } } }`;
  const put = async (paymentId: string, allocations: { invoiceId: string; amount: number }[]) =>
    (await run(ALLOCATE, { id: paymentId, allocations: allocations.map((entry) => ({ invoiceId: entry.invoiceId, amount: usd(entry.amount) })) })).data!.paymentAllocate as {
      payment: Record<string, unknown> | null;
      errors: Errors;
    };

  it("goes on an open invoice of the same customer, never above the credit or the balance", async () => {
    const paid = await issuedInvoice(10_000);
    const paymentId = await pay([{ invoiceId: paid, amount: 10_000 }]);
    // A credit note of 4,000 frees 4,000 of the payment as credit.
    expect((await credit(paid, 4_000)).errors).toEqual([]);
    const open = await issuedInvoice(3_000);
    const other = await issuedInvoice(5_000);
    expect((await put(paymentId, [{ invoiceId: open, amount: 3_001 }])).errors).toEqual([{ code: "GUARD_FAILED", reason: "amount_too_high", field: ["allocations", "0", "invoiceId"] }]);
    expect(
      (
        await put(paymentId, [
          { invoiceId: open, amount: 3_000 },
          { invoiceId: other, amount: 1_001 },
        ])
      ).errors,
    ).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["allocations"] }]);
    const answer = await put(paymentId, [
      { invoiceId: open, amount: 3_000 },
      { invoiceId: other, amount: 1_000 },
    ]);
    expect(answer.errors).toEqual([]);
    expect(answer.payment).toMatchObject({ unallocated: { amount: "0" } });
    expect(await invoice(open)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    expect(await invoice(other)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "4000" } });
  });

  it("cannot take money that a card refund from an invoice holds while it waits for the provider", async () => {
    setPaymentProvider(createFakePaymentProvider());
    const paid = await issuedInvoice(10_000);
    const paymentId = await cardPayment(paid, 10_000, `pi_${newId()}`);
    expect((await refund(paymentId, 5_000)).errors).toEqual([]);
    // A credit note of the whole invoice frees only the 5,000 still on it; the other 5,000 waits to go back to the card.
    expect((await credit(paid, 10_000)).errors).toEqual([]);
    const open = await issuedInvoice(8_000);
    expect((await put(paymentId, [{ invoiceId: open, amount: 5_001 }])).errors).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["allocations"] }]);
    expect((await put(paymentId, [{ invoiceId: open, amount: 5_000 }])).errors).toEqual([]);
    // The provider confirms the refund, and its money was never put anywhere else.
    await sendRefund((await requested(paymentId))[0]);
    expect(await payment(paymentId)).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: "5000" }, unallocated: { amount: "0" } });
    expect(await invoice(open)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "3000" } });
  });

  // Review of #649: putting credit on an invoice while a credit note on it gives money of the same payment back never
  // deadlocks. The credit note writes allocations, whose foreign key takes a key-share lock of the payment.
  it(
    "goes on an invoice while a credit note on it frees money of the same payment, without a deadlock",
    async () => {
      for (let round = 0; round < 3; round += 1) {
        const target = await issuedInvoice(10_000);
        const other = await issuedInvoice(4_000);
        const paymentId = await pay([
          { invoiceId: target, amount: 6_000 },
          { invoiceId: other, amount: 4_000 },
        ]);
        expect((await credit(other, 4_000)).errors).toEqual([]);
        const [allocated, credited] = await Promise.all([
          run(ALLOCATE, { id: paymentId, allocations: [{ invoiceId: target, amount: usd(2_000) }] }),
          run(CREDIT, { invoiceId: target, amount: usd(5_000), reason: "Price agreed again" }),
        ]);
        // Neither fails on the database. The credit note always goes; credit put after it finds the invoice paid.
        expect(allocated.errors ?? []).toEqual([]);
        expect(credited.errors ?? []).toEqual([]);
        expect(credited.data!.creditNoteIssue.errors).toEqual([]);
        expect([[], [{ code: "VALIDATION", reason: "invalid", field: ["allocations", "0", "invoiceId"] }]]).toContainEqual(allocated.data!.paymentAllocate.errors);
      }
    },
    CONCURRENT_TEST_MS,
  );

  it("is refused for an invoice of another customer", async () => {
    const paid = await issuedInvoice(2_000);
    const paymentId = await pay([{ invoiceId: paid, amount: 2_000 }]);
    expect((await credit(paid, 1_000)).errors).toEqual([]);
    const stranger = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Sue Stranger" } })).data!
      .customerSave.customer.id;
    const saved = await run(SAVE, { input: { customerId: stranger, kind: "STANDALONE", lines: [{ description: "Other", quantity: "1", unitPrice: usd(1_000) }] } });
    const theirs = saved.data!.invoiceSave.invoice.id;
    expect((await run(ISSUE, { id: theirs })).data!.invoiceIssue.errors).toEqual([]);
    expect((await put(paymentId, [{ invoiceId: theirs, amount: 500 }])).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["allocations", "0", "invoiceId"] }]);
  });
});
