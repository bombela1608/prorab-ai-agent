import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { createDatabase } from "@/platform/db";
import { emailSender } from "@/platform/email";
import type { FakeEmailSender } from "@/platform/email/fake";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { platformUrl } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { companyLines, totalRows } from "./pdf";
import { CREDIT_NOTE_ISSUED } from "./billing";
import { INVOICE_SEND_REQUESTED, makeCreditNotePdf, sendInvoice, sendReceipt } from "./sending";

// MVP-B8, the PDF of an invoice and its email. The worker's handler gets the events of this company directly, as the
// worker would; the file store and the email service are the fakes in memory.
process.env.FILES_ADAPTER = "fake";
process.env.EMAIL_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };

const INVOICE = "id number status sentTo sentAt sendFailedAt pdf { id name mimeType scanState downloadUrl }";
const SAVE = `mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }`;
const ISSUE = `mutation($id: ID!) { invoiceIssue(id: $id) { invoice { ${INVOICE} } errors { code reason } } }`;
const SEND = `mutation($id: ID!, $email: String) { invoiceSend(id: $id, email: $email) { invoice { ${INVOICE} } errors { code reason field } } }`;
const READ = `query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`;
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const mail = () => emailSender() as FakeEmailSender;
const strip = (errors: { code: string; reason?: string | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));
const handled = new Set<string>();

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ivy Invoice");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
});

async function customer(email: string | null, other?: string) {
  // Another email first, so the main one must be chosen by its mark, not by its age.
  const contacts = [...(other ? [{ kind: "EMAIL", value: other, isPrimary: false }] : []), ...(email ? [{ kind: "EMAIL", value: email, isPrimary: true }] : [])];
  return (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Carla Customer", contacts } })).data!.customerSave.customer.id as string;
}

/** An issued invoice of $250.00 for a customer. */
async function issued(customerId: string) {
  const save = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: { amount: "25000", currency: "USD" } }] } });
  const answer = await run(ISSUE, { id: save.data!.invoiceSave.invoice.id });
  expect(answer.data!.invoiceIssue.errors).toEqual([]);
  return answer.data!.invoiceIssue.invoice as { id: string; number: string };
}

/** Gives the new events of one type for this invoice to the handler, as the worker does, and returns how many. */
async function deliver(invoiceId: string, type: string) {
  const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: invoiceId, eventType: type }, orderBy: { createdAt: "asc" } });
  let count = 0;
  for (const event of events.filter((entry) => !handled.has(entry.id))) {
    const payload = event.payload as { data: Record<string, unknown> };
    await sendInvoice({ id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: payload.data });
    handled.add(event.id);
    count += 1;
  }
  return count;
}

const read = async (id: string) => (await run(READ, { id })).data!.invoice;
const sentTo = (address: string) => mail().sent.filter((email) => email.to === address);

describe("an issued invoice", () => {
  it("gets its PDF once, which goes to the main email of the customer", async () => {
    const address = `carla-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address, `old-${Date.now()}@customer.example`));
    expect(await deliver(invoice.id, "invoice.issued")).toBe(1);

    const [email] = sentTo(address);
    expect(email.subject).toBe(`Invoice ${invoice.number} from Company ${company.slug}`);
    expect(email.text).toContain("$250.00");
    // #239: without a phone or email of the company (#243), the email ends with its name and the address of its location.
    expect(email.text).toContain(`please contact Company ${company.slug}:\n\nCompany ${company.slug}\n1 Main St\nSeattle WA 98101`);
    expect(email.attachments).toHaveLength(1);
    const pdf = email.attachments![0];
    expect(pdf).toMatchObject({ fileName: `${invoice.number}.pdf`, contentType: "application/pdf" });
    expect(new TextDecoder().decode(pdf.content.slice(0, 5))).toBe("%PDF-");

    const shown = await read(invoice.id);
    expect(shown).toMatchObject({ sentTo: address, sendFailedAt: null, pdf: { name: `${invoice.number}.pdf`, mimeType: "application/pdf", scanState: "CLEAN" } });
    expect(shown.sentAt).not.toBeNull();
    const download = await (fileStore() as FakeFileStore).fetch(shown.pdf.downloadUrl);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(pdf.content);

    // Delivered again, as after a worker that stopped before the event was marked done (#571): no second email.
    handled.clear();
    expect(await deliver(invoice.id, "invoice.issued")).toBe(1);
    expect(sentTo(address)).toHaveLength(1);
  });

  // Issue #236 (owner's decision of 2026-12-19): the name of the job of the order is in the subject and the text.
  it("of an order with a job name tells the customer which job it is for", async () => {
    const address = `job-${Date.now()}@customer.example`;
    const customerId = await customer(address);
    const { id: locationId } = await owner.location.findFirstOrThrow({ where: { tenantId: company.id } });
    const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
      input: { kind: "SERVICE", name: "Faucet swap", unit: "job", durationMinutes: 60, price: { amount: "25000", currency: "USD" } },
    });
    const created = await run("mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } errors { code } } }", {
      input: { customerId, locationId, name: "Kitchen faucet replacement", lines: [{ catalogItemId: service.data!.catalogItemSave.catalogItem.id, quantity: "1", fulfilment: "APPOINTMENT" }] },
    });
    expect(created.data!.orderCreate.errors).toEqual([]);
    const orderId = created.data!.orderCreate.salesOrder.id as string;
    // Only a confirmed order can be billed (#235). Confirming needs a planned visit, which this test of the email does
    // not need, so the order is set to confirmed directly.
    await owner.salesOrder.update({ where: { id: orderId }, data: { status: "confirmed" } });
    const save = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ description: "Faucet swap", quantity: "1", unitPrice: { amount: "25000", currency: "USD" } }] } });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    const answer = await run(ISSUE, { id: save.data!.invoiceSave.invoice.id });
    expect(answer.data!.invoiceIssue.errors).toEqual([]);
    const invoice = answer.data!.invoiceIssue.invoice as { id: string; number: string };
    await deliver(invoice.id, "invoice.issued");

    const [email] = sentTo(address);
    expect(email.subject).toBe(`Invoice ${invoice.number} for Kitchen faucet replacement from Company ${company.slug}`);
    expect(email.text).toContain(`invoice ${invoice.number} from Company ${company.slug} for Kitchen faucet replacement.`);
    // It ends as every invoice email does, with how to reach the company and its address (#239, #243).
    expect(email.text).toContain(`please contact Company ${company.slug}:\n\nCompany ${company.slug}\n1 Main St\nSeattle WA 98101`);
  });

  it("without an email of the customer is issued, has its PDF, and nothing is sent", async () => {
    const invoice = await issued(await customer(null));
    const before = mail().sent.length;
    await deliver(invoice.id, "invoice.issued");
    expect(mail().sent.length).toBe(before);
    expect(await read(invoice.id)).toMatchObject({ status: "OPEN", sentTo: null, sentAt: null, pdf: { scanState: "CLEAN" } });
  });

  // MVP-B8, done when 6.
  it("is issued while the email service is down, and its email follows when the service is back", async () => {
    const address = `down-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address));
    mail().failNext(1);
    await expect(deliver(invoice.id, "invoice.issued")).rejects.toThrow();
    const failed = await read(invoice.id);
    expect(failed).toMatchObject({ status: "OPEN", sentAt: null });
    expect(failed.sendFailedAt).not.toBeNull();
    expect(sentTo(address)).toHaveLength(0);

    // The event bus repeats the event; the service is back now.
    handled.clear();
    await deliver(invoice.id, "invoice.issued");
    const sent = await read(invoice.id);
    expect(sent).toMatchObject({ sentTo: address, sendFailedAt: null });
    expect(sentTo(address)).toHaveLength(1);
    // The PDF of the first try is the one that was sent.
    expect(sent.pdf.id).toBe(failed.pdf.id);
  });
});

describe("a company that is closing (#325)", () => {
  it("sends no invoice to its customers, and the invoice stays unsent", async () => {
    const address = `closing-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address));
    await owner.tenant.update({ where: { id: company.id }, data: { status: "closing" } });
    try {
      expect(await deliver(invoice.id, "invoice.issued")).toBe(1);
    } finally {
      await owner.tenant.update({ where: { id: company.id }, data: { status: "active" } });
    }
    expect(sentTo(address)).toEqual([]);
    expect(await read(invoice.id)).toMatchObject({ sentTo: null, sentAt: null, pdf: null });
  });
});

describe("invoiceSend", () => {
  it("sends the same PDF again, also to another address", async () => {
    const address = `first-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address));
    await deliver(invoice.id, "invoice.issued");
    const first = await read(invoice.id);

    const other = `Accounts-${Date.now()}@Customer.example`;
    const answer = await run(SEND, { id: invoice.id, email: other });
    expect(answer.data!.invoiceSend.errors).toEqual([]);
    expect(await deliver(invoice.id, INVOICE_SEND_REQUESTED)).toBe(1);
    const [again] = sentTo(other.toLowerCase());
    expect(again.attachments![0].content).toEqual(sentTo(address)[0].attachments![0].content);
    const shown = await read(invoice.id);
    expect(shown).toMatchObject({ sentTo: other.toLowerCase(), pdf: { id: first.pdf.id } });
    expect(await owner.fileObject.count({ where: { tenantId: company.id, storageKey: { contains: invoice.id } } })).toBe(1);

    // Without an address it goes to the main email of the customer again.
    expect((await run(SEND, { id: invoice.id })).data!.invoiceSend.errors).toEqual([]);
    await deliver(invoice.id, INVOICE_SEND_REQUESTED);
    expect(sentTo(address)).toHaveLength(2);

    // The last request delivered again sends nothing more (#571).
    const requests = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: invoice.id, eventType: INVOICE_SEND_REQUESTED }, orderBy: { createdAt: "asc" } });
    handled.delete(requests.at(-1)!.id);
    expect(await deliver(invoice.id, INVOICE_SEND_REQUESTED)).toBe(1);
    expect(sentTo(address)).toHaveLength(2);
  });

  it("needs an issued invoice, a valid address, and an address when the customer has none", async () => {
    const withoutEmail = await customer(null);
    const draft = await run(SAVE, { input: { customerId: withoutEmail, kind: "STANDALONE", lines: [{ description: "Fee", quantity: "1", unitPrice: { amount: "100", currency: "USD" } }] } });
    const draftId = draft.data!.invoiceSave.invoice.id;
    expect(strip((await run(SEND, { id: draftId, email: "a@b.example" })).data!.invoiceSend.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    const invoice = await issued(withoutEmail);
    expect(strip((await run(SEND, { id: invoice.id })).data!.invoiceSend.errors)).toEqual([{ code: "GUARD_FAILED", reason: "email_missing" }]);
    expect(strip((await run(SEND, { id: invoice.id, email: "not an email" })).data!.invoiceSend.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
  });
});

// #243: the phone and email of the company, when it gave them, show in the email and on the PDF.
describe("the phone and email of the company", () => {
  it("are named in the email after the questions, with the name and address still at the end", async () => {
    const where = { tenantId: company.id, key: "company.contact" };
    await owner.tenantSetting.create({ data: { id: crypto.randomUUID(), ...where, value: { phone: "(206) 555-0142", email: "office@ivy.example" } } });
    try {
      const address = `questions-${Date.now()}@customer.example`;
      const invoice = await issued(await customer(address));
      await deliver(invoice.id, "invoice.issued");
      const [email] = sentTo(address);
      expect(email.text).toContain(`Questions? Call (206) 555-0142 or write to office@ivy.example.\n\nCompany ${company.slug}\n1 Main St\nSeattle WA 98101`);
      expect(email.text).not.toContain("please contact");
      await owner.tenantSetting.updateMany({ where, data: { value: { phone: "(206) 555-0142", email: "" } } });
      const phoneOnly = `phone-${Date.now()}@customer.example`;
      await deliver((await issued(await customer(phoneOnly))).id, "invoice.issued");
      expect(sentTo(phoneOnly)[0].text).toContain("Questions? Call (206) 555-0142.\n\n");
    } finally {
      await owner.tenantSetting.deleteMany({ where });
    }
  });

  it("follow the address on the PDF, and are left out when not given", () => {
    const address = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101" };
    const brand = { name: "Ivy", legalName: "Ivy", logo: null };
    expect(companyLines({ brand, address, phone: "(206) 555-0142", email: "office@ivy.example" })).toEqual(["1 Main St", "Seattle WA 98101", "(206) 555-0142", "office@ivy.example"]);
    expect(companyLines({ brand, address, phone: "", email: "" })).toEqual(["1 Main St", "Seattle WA 98101"]);
    // #418: with a display name, the legal name comes first under it.
    expect(companyLines({ brand: { ...brand, name: "Ivy Plumbing" }, address, phone: "", email: "" })).toEqual(["Ivy", "1 Main St", "Seattle WA 98101"]);
  });
});

// #418: the logo and the display name are on the invoices issued from now on; an invoice made before keeps its PDF.
describe("the look of the company", () => {
  it("puts the display name and the logo on an invoice issued after it was saved, and the legal name under it", async () => {
    const pdfText = async (bytes: Uint8Array) => (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
    const before = `before-${Date.now()}@customer.example`;
    await deliver((await issued(await customer(before))).id, "invoice.issued");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const logoKey = `${company.id}/logos/${newId()}.png`;
    await fileStore().write({ key: logoKey, content: new Uint8Array(png), contentType: "image/png" });
    const logoId = newId();
    await owner.fileObject.create({ data: { id: logoId, tenantId: company.id, storageKey: logoKey, name: "logo.png", mimeType: "image/png", sizeBytes: BigInt(png.length), scanState: "clean", uploadedByType: "member" } });
    await owner.tenantBranding.create({ data: { id: newId(), tenantId: company.id, displayName: "Ivy Plumbing", logoFileId: logoId } });
    try {
      const after = `after-${Date.now()}@customer.example`;
      await deliver((await issued(await customer(after))).id, "invoice.issued");
      const text = await pdfText(sentTo(after)[0].attachments![0].content);
      expect(text).toContain("Ivy Plumbing");
      expect(text).toContain(`Company ${company.slug}`);
      expect(await pdfText(sentTo(before)[0].attachments![0].content)).not.toContain("Ivy Plumbing");
    } finally {
      await owner.tenantBranding.deleteMany({ where: { tenantId: company.id } });
    }
  });
});

describe("the totals of the PDF (#357)", () => {
  const document = { status: "partially_paid", currency: "USD", subtotal: BigInt(14_500), discount: BigInt(500), taxTotal: BigInt(950), total: BigInt(15_450), balance: BigInt(10_450) };

  it("show the discounts in the lines, the subtotal, the tax of each rate, the total and what was paid", () => {
    const taxes = [
      { rate: "0.1", tax: BigInt(450) },
      { rate: "0.05", tax: BigInt(500) },
    ];
    expect(totalRows({ ...document, taxes })).toEqual([
      ["Discounts on the lines", "−$5.00"],
      ["Subtotal", "$145.00"],
      ["Tax 10 %", "$4.50"],
      ["Tax 5 %", "$5.00"],
      ["Total", "$154.50"],
      ["Paid", "$50.00"],
    ]);
  });

  it("show no money paid on a void invoice, as the page does (paidOf)", () => {
    const rows = totalRows({ ...document, status: "void", taxes: [] });
    expect(rows.at(-1)).toEqual(["Paid", "$0.00"]);
  });

  it("leave out the discounts when there are none, and show one tax row without a rate", () => {
    expect(totalRows({ ...document, discount: BigInt(0), taxTotal: BigInt(0), total: BigInt(14_500), balance: BigInt(14_500), taxes: [] })).toEqual([
      ["Subtotal", "$145.00"],
      ["Tax", "$0.00"],
      ["Total", "$145.00"],
      ["Paid", "$0.00"],
    ]);
  });
});

// PILOT-B5 part 2: a credit note gets its PDF once, from the worker, and the invoice page links it.
describe("a credit note", () => {
  const CREDIT = `mutation($invoiceId: ID!, $amount: MoneyInput!, $reason: String!) {
    creditNoteIssue(invoiceId: $invoiceId, amount: $amount, reason: $reason) { creditNote { id number } errors { code reason } } }`;
  const NOTES = "query($id: ID!) { invoice(id: $id) { creditNotes { id number pdf { name mimeType scanState downloadUrl } } } }";
  const textOf = async (bytes: Uint8Array) => (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;

  it("gets its PDF once, with its number, the invoice, the customer, the reason and the money", async () => {
    const invoice = await issued(await customer(null));
    const answer = await run(CREDIT, { invoiceId: invoice.id, amount: { amount: "5000", currency: "USD" }, reason: "Scratched door" });
    expect(answer.data!.creditNoteIssue.errors).toEqual([]);
    const note = answer.data!.creditNoteIssue.creditNote as { id: string; number: string };
    const notes = async () => (await run(NOTES, { id: invoice.id })).data!.invoice.creditNotes;
    expect((await notes())[0].pdf).toBeNull();

    const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: note.id, eventType: CREDIT_NOTE_ISSUED } });
    expect(events).toHaveLength(1);
    const event = { id: events[0].id, type: CREDIT_NOTE_ISSUED, tenantId: company.id, occurredAt: events[0].createdAt, entity: { type: "credit_note", id: note.id }, data: {} };
    // Twice at the same time, as two workers would: one file names it.
    await Promise.all([makeCreditNotePdf(event), makeCreditNotePdf(event)]);
    await makeCreditNotePdf(event);
    expect(await owner.fileObject.count({ where: { tenantId: company.id, name: `${note.number}.pdf` } })).toBe(1);

    const [shown] = await notes();
    expect(shown).toMatchObject({ number: note.number, pdf: { name: `${note.number}.pdf`, mimeType: "application/pdf", scanState: "CLEAN" } });
    const download = await (fileStore() as FakeFileStore).fetch(shown.pdf.downloadUrl);
    const text = await textOf(new Uint8Array(await download.arrayBuffer()));
    for (const part of [`Credit note ${note.number}`, `For invoice: ${invoice.number}`, "Carla Customer", "Scratched door", "Total credited", "$50.00", `Company ${company.slug}`]) expect(text).toContain(part);
  });
});

// PILOT-B5 part 2: every received payment gets a receipt R-n with its PDF, emailed once when the customer has an address.
describe("a received payment", () => {
  const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }";
  const PAYMENT = "query($id: ID!) { payment(id: $id) { receipt { name mimeType scanState downloadUrl } } }";
  const textOf = async (bytes: Uint8Array) => (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;

  async function record(customerId: string, allocations: { invoiceId: string; amount: number }[], amount: number) {
    const usd = (cents: number) => ({ amount: String(cents), currency: "USD" });
    const answer = await run(RECORD, { input: { customerId, method: "CHECK", amount: usd(amount), allocations: allocations.map((entry) => ({ invoiceId: entry.invoiceId, amount: usd(entry.amount) })) } });
    expect(answer.data!.paymentRecordOffline.errors).toEqual([]);
    return answer.data!.paymentRecordOffline.payment.id as string;
  }

  /** Gives the event of the received payment to the handler, as the worker does. */
  async function receive(paymentId: string) {
    const [event] = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: paymentId, eventType: "payment.recorded_offline" } });
    await sendReceipt({ id: event.id, type: event.eventType, tenantId: company.id, occurredAt: event.createdAt, entity: { type: "payment", id: paymentId }, data: {} });
  }
  const receiptOf = async (paymentId: string) => (await run(PAYMENT, { id: paymentId })).data!.payment.receipt;
  const SETTING = "mutation($value: JSON!) { tenantSettingSet(key: \"receipts.send\", value: $value) { errors { code reason } } }";
  const MESSAGES = "mutation($value: JSON!) { tenantSettingSet(key: \"messages.send\", value: $value) { errors { code reason } } }";
  const messagesToCustomers = async (value: boolean) => expect((await run(MESSAGES, { value })).data!.tenantSettingSet.errors).toEqual([]);
  // Receipts go out only while messages to customers are on at all (PILOT-B8), so the tests that send them switch both.
  const emailReceipts = async (value: boolean) => {
    await messagesToCustomers(true);
    expect((await run(SETTING, { value })).data!.tenantSettingSet.errors).toEqual([]);
  };

  // Eugene's rule: no email goes to real customers until he agrees, so a company sends receipts only once switched on.
  it("by default is given its receipt and PDF, and no email goes to the customer", async () => {
    const address = `quiet-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address));
    const customerId = (await owner.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).customerId;
    const paymentId = await record(customerId, [{ invoiceId: invoice.id, amount: 25000 }], 25000);
    await receive(paymentId);
    expect(await receiptOf(paymentId)).toMatchObject({ mimeType: "application/pdf" });
    expect(sentTo(address)).toHaveLength(0);
    expect(await owner.receipt.findFirstOrThrow({ where: { tenantId: company.id, paymentId } })).toMatchObject({ sentTo: null, sentAt: null });
  });

  // Review of #667: the owner's switch of all messages to customers stops receipt emails too.
  it("with receipts switched on but messages to customers off is given its receipt and PDF, and no email goes", async () => {
    await emailReceipts(true);
    await messagesToCustomers(false);
    try {
      const address = `master-${Date.now()}@customer.example`;
      const invoice = await issued(await customer(address));
      const customerId = (await owner.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).customerId;
      const paymentId = await record(customerId, [{ invoiceId: invoice.id, amount: 3000 }], 3000);
      await receive(paymentId);
      expect(await receiptOf(paymentId)).toMatchObject({ mimeType: "application/pdf" });
      expect(sentTo(address)).toHaveLength(0);
      expect(await owner.receipt.findFirstOrThrow({ where: { tenantId: company.id, paymentId } })).toMatchObject({ sentTo: null, sentAt: null });
    } finally {
      await messagesToCustomers(true);
    }
  });

  const numberOf = async (paymentId: string) => (await owner.receipt.findFirstOrThrow({ where: { tenantId: company.id, paymentId } })).number;

  it("gets a receipt with the next number, its PDF, and one email to the customer once the company sends receipts", async () => {
    await emailReceipts(true);
    const address = `paid-${Date.now()}@customer.example`;
    const invoice = await issued(await customer(address));
    const customerId = (await owner.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).customerId;
    const paymentId = await record(customerId, [{ invoiceId: invoice.id, amount: 25000 }], 25000);
    expect(await receiptOf(paymentId)).toBeNull();

    await receive(paymentId);
    await receive(paymentId);
    const number = await numberOf(paymentId);
    expect(number).toMatch(/^R-\d+$/);
    const sent = sentTo(address);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`Receipt for $250.00 from Company ${company.slug}`);
    expect(sent[0].text).toContain(`thank you for your payment of $250.00`);
    expect(sent[0].attachments![0]).toMatchObject({ fileName: `${number}.pdf`, contentType: "application/pdf" });

    const receipt = await receiptOf(paymentId);
    expect(receipt).toMatchObject({ name: `${number}.pdf`, mimeType: "application/pdf", scanState: "CLEAN" });
    const download = new Uint8Array(await (await (fileStore() as FakeFileStore).fetch(receipt.downloadUrl)).arrayBuffer());
    expect(download).toEqual(sent[0].attachments![0].content);
    const text = await textOf(download);
    for (const part of [`Receipt ${number}`, "Carla Customer", "Check", invoice.number, "Amount paid", "$250.00", `Company ${company.slug}`]) expect(text).toContain(part);

    // The next payment gets the next number.
    const next = await issued(customerId);
    const second = await record(customerId, [{ invoiceId: next.id, amount: 1000 }], 1000);
    await receive(second);
    expect(Number((await numberOf(second)).slice(2))).toBe(Number(number.slice(2)) + 1);
  });

  it("without an email of the customer keeps its receipt and sends nothing; a failed email is sent when the service is back", async () => {
    await emailReceipts(true);
    const quiet = await customer(null);
    const paymentId = await record(quiet, [{ invoiceId: (await issued(quiet)).id, amount: 5000 }], 5000);
    const before = mail().sent.length;
    await receive(paymentId);
    expect(mail().sent.length).toBe(before);
    expect(await receiptOf(paymentId)).toMatchObject({ mimeType: "application/pdf" });

    const address = `later-${Date.now()}@customer.example`;
    const payer = await customer(address);
    const owed = await issued(payer);
    const other = await record(payer, [{ invoiceId: owed.id, amount: 7000 }], 7000);
    mail().failNext(1);
    await expect(receive(other)).rejects.toThrow();
    expect(sentTo(address)).toHaveLength(0);
    const fileId = async () => (await owner.receipt.findFirstOrThrow({ where: { tenantId: company.id, paymentId: other } })).fileId;
    const first = await fileId();
    expect(first).not.toBeNull();
    await receive(other);
    expect(sentTo(address)).toHaveLength(1);
    // The PDF of the first try is the one that was sent, under the same number.
    expect(await fileId()).toBe(first);
    expect(await owner.receipt.count({ where: { tenantId: company.id, paymentId: other } })).toBe(1);
  });

  it("are switched on only by the owner: an admin is refused", async () => {
    const admin = await createLogin(owner, "Ada Admin");
    await addMember(owner, company.id, admin, "admin");
    await emailReceipts(false);
    const asAdmin = (value: boolean) => staff(company.slug, admin.cookie, SETTING, { value });
    expect((await asAdmin(true)).data!.tenantSettingSet.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only" }]);
    expect((await owner.tenantSetting.findFirstOrThrow({ where: { tenantId: company.id, key: "receipts.send" } })).value).toBe(false);
    // Other settings stay with tenant.manage.
    const other = await staff(company.slug, admin.cookie, 'mutation { tenantSettingSet(key: "reminders.visits", value: false) { errors { code } } }');
    expect(other.data!.tenantSettingSet.errors).toEqual([]);
  });

  it("is sent again with the same Message-ID when the worker stopped after sending it", async () => {
    await emailReceipts(true);
    const address = `again-${Date.now()}@customer.example`;
    const payer = await customer(address);
    const paymentId = await record(payer, [{ invoiceId: (await issued(payer)).id, amount: 4000 }], 4000);
    await receive(paymentId);
    // The worker stopped after the email went and before it saved that: the event comes again.
    const receipt = await owner.receipt.findFirstOrThrow({ where: { tenantId: company.id, paymentId } });
    await owner.receipt.update({ where: { id: receipt.id }, data: { sentAt: null, sentTo: null } });
    await receive(paymentId);
    const ids = sentTo(address).map((sent) => sent.messageId);
    expect(ids).toEqual([`<receipt-${receipt.id}@${company.slug}.${platformUrl().host}>`, `<receipt-${receipt.id}@${company.slug}.${platformUrl().host}>`]);
  });

  it("taken back before the worker comes to it gets no receipt and no email", async () => {
    await emailReceipts(true);
    const address = `back-${Date.now()}@customer.example`;
    const payer = await customer(address);
    const paymentId = await record(payer, [{ invoiceId: (await issued(payer)).id, amount: 3000 }], 3000);
    // The check bounced, and the office took the payment back before the worker ran.
    await owner.payment.update({ where: { id: paymentId }, data: { status: "failed" } });
    await receive(paymentId);
    expect(await owner.receipt.count({ where: { tenantId: company.id, paymentId } })).toBe(0);
    expect(sentTo(address)).toHaveLength(0);
  });
});
