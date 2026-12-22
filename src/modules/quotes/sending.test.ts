import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { extractText, getDocumentProxy } from "unpdf";
import { createDatabase } from "@/platform/db";
import { emailSender } from "@/platform/email";
import type { FakeEmailSender } from "@/platform/email/fake";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import type { EventBus } from "@/platform/events";
import { makeSkippedQuotePdfs, quotePdf, registerQuoteHandlers, sendQuote, sendQuoteAccepted } from "./sending";

/**
 * Renders as the app does. A test can hold a render back, to let another worker pass it, and make each render differ as
 * two renders a second apart do: react-pdf writes the time into the file.
 */
const renders = vi.hoisted(() => ({ count: 0, vary: false, gate: null as Promise<void> | null }));
vi.mock("./pdf", async (original) => {
  const actual = await original<typeof import("./pdf")>();
  return {
    ...actual,
    renderQuotePdf: async (document: Parameters<typeof actual.renderQuotePdf>[0]) => {
      const bytes = await actual.renderQuotePdf(document);
      renders.count += 1;
      if (!renders.vary) return bytes;
      const gate = renders.gate;
      renders.gate = null;
      if (gate) await gate;
      return new Uint8Array([...bytes, ...new TextEncoder().encode(`\n% render ${renders.count}\n`)]);
    },
  };
});

// PILOT-B4, PDF and emails (#418): the worker makes the PDF of a sent quote once, stores its checksum, and sends the
// quote and the accepted quote to the customer. The handlers get the events of this company directly, as the worker
// would; the file store and the email service are the fakes in memory.
process.env.FILES_ADAPTER = "fake";
process.env.EMAIL_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
/** A PNG of one pixel, as a logo. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const QUOTE = "id number revision status pdf { id name }";
const SAVE = `mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { ${QUOTE} } errors { code reason field } } }`;
const SUBMIT = `mutation($id: ID!) { quoteSubmit(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const APPROVE = `mutation($id: ID!) { quoteApprove(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const REVISE = `mutation($id: ID!) { quoteRevise(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const ACCEPT = `mutation($id: ID!, $note: String!) { quoteAccept(id: $id, note: $note) { quote { ${QUOTE} } errors { code reason field } } }`;
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

type Quote = { id: string; number: string; revision: number; status: string };

let founder: TestLogin;
let ops: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let heater: string;
const run = (query: string, variables: Record<string, unknown>, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const mail = () => emailSender() as FakeEmailSender;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const handled = new Set<string>();

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Quincy Quote");
  company = await createStaffCompany(owner, founder);
  ops = await createLogin(owner, "Opal Operations");
  await addMember(owner, company.id, ops, "operations");
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const service = { kind: "SERVICE", name: "Water heater", unit: "visit", durationMinutes: 60, price: { amount: "25000", currency: "USD" } };
  heater = (await run(SERVICE, { input: service })).data!.catalogItemSave.catalogItem.id;
});

async function customer(email: string | null) {
  const contacts = email ? [{ kind: "EMAIL", value: email, isPrimary: true }] : [];
  return (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Carla Customer", contacts } })).data!.customerSave.customer.id as string;
}

async function act(query: string, variables: Record<string, unknown>, login: TestLogin = founder): Promise<Quote> {
  const answer = Object.values((await run(query, variables, login)).data!)[0] as { quote: Quote; errors: unknown[] };
  expect(answer.errors).toEqual([]);
  return answer.quote;
}

/** A quote of $250.00 for the customer, sent by the founder, or by operations when it is larger than their limit. */
async function sent(customerId: string, cents = 25_000, login: TestLogin = founder) {
  const draft = await act(SAVE, { input: { customerId, locationId, lines: [{ catalogItemId: heater, quantity: "1", unitPrice: { amount: String(cents), currency: "USD" } }] } }, login);
  return act(SUBMIT, { id: draft.id }, login);
}

/** Gives the new events of one type for this quote to the handler, as the worker does, and returns how many. */
async function deliver(quoteId: string, type: string) {
  const handler = type === "quote.accepted" ? sendQuoteAccepted : sendQuote;
  const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: quoteId, eventType: type }, orderBy: { createdAt: "asc" } });
  let count = 0;
  for (const event of events.filter((entry) => !handled.has(entry.id))) {
    const payload = event.payload as { data: Record<string, unknown> };
    await handler({ id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: payload.data });
    handled.add(event.id);
    count += 1;
  }
  return count;
}

const sentTo = (address: string) => mail().sent.filter((email) => email.to === address);
const textOf = async (bytes: Uint8Array) => (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;

/** The stored PDF of a quote: its checksum on the quote and on the file, and the checksum of the bytes of the file. */
async function stored(quoteId: string) {
  const quote = await owner.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { pdfFile: true } });
  expect(quote.pdfFile).not.toBeNull();
  const content = await fileStore().read(quote.pdfFile!.storageKey);
  return { checksum: quote.pdfChecksum, fileChecksum: quote.pdfFile!.checksum, downloaded: sha256(content), fileId: quote.pdfFile!.id, content };
}

describe("a sent quote", () => {
  it("gets its PDF once, with the link, to the main email of the customer, from the name of the company", async () => {
    const address = `carla-${Date.now()}@customer.example`;
    const quote = await sent(await customer(address));
    expect(await deliver(quote.id, "quote.submitted")).toBe(1);

    const [email] = sentTo(address);
    expect(email.subject).toBe(`Quote ${quote.number} from Company ${company.slug}`);
    expect(email.fromName).toBe(`Company ${company.slug}`);
    expect(email.text).toContain(`attached is quote ${quote.number} from Company ${company.slug} for $250.00.`);
    expect(email.text).toMatch(new RegExp(`To accept or decline it, open https?://${company.slug}\\.[^/]+/q/`));
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments![0]).toMatchObject({ fileName: `${quote.number}.pdf`, contentType: "application/pdf" });

    // Done when 2: the stored checksum is that of the file the customer can download, and of the file they got.
    const pdf = await stored(quote.id);
    expect(pdf.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(pdf.fileChecksum).toBe(pdf.checksum);
    expect(pdf.downloaded).toBe(pdf.checksum);
    expect(sha256(email.attachments![0].content)).toBe(pdf.checksum);
    const text = await textOf(pdf.content);
    expect(text).toContain(`Quote ${quote.number}`);
    expect(text).toContain("Carla Customer");
    expect(text).toContain("Water heater");
    expect(text).toContain("$250.00");

    // Delivered again, as after a crash of the worker: the same file, not a second one.
    handled.clear();
    await deliver(quote.id, "quote.submitted");
    expect((await stored(quote.id)).fileId).toBe(pdf.fileId);
    // And no second email (#571).
    expect(sentTo(address)).toHaveLength(1);
    expect(await owner.fileObject.count({ where: { tenantId: company.id, storageKey: { contains: quote.id } } })).toBe(1);
  });

  // Done when 2, after a revision.
  it("keeps the PDF the customer had after a revision, and the revision gets its own", async () => {
    const address = `revised-${Date.now()}@customer.example`;
    const first = await sent(await customer(address));
    await deliver(first.id, "quote.submitted");
    const before = await stored(first.id);

    const next = await act(REVISE, { id: first.id });
    await owner.quoteLine.updateMany({ where: { quoteId: next.id }, data: { description: "Water heater, 50 gal" } });
    const second = await act(SUBMIT, { id: next.id });
    expect(second.revision).toBe(2);
    await deliver(second.id, "quote.submitted");

    const after = await stored(first.id);
    expect(after).toMatchObject({ checksum: before.checksum, downloaded: before.checksum, fileId: before.fileId });
    const revised = await stored(second.id);
    expect(revised.checksum).not.toBe(before.checksum);
    expect(revised.downloaded).toBe(revised.checksum);
    expect(await textOf(revised.content)).toContain(`Quote ${first.number}, revision 2`);
    expect(sentTo(address).map((email) => email.attachments![0].fileName)).toEqual([`${first.number}.pdf`, `${first.number}-2.pdf`]);
  });

  it("waits for its approval, then is sent when approved", async () => {
    const address = `approved-${Date.now()}@customer.example`;
    // Above the 10,000 dollars of operations.
    const quote = await sent(await customer(address), 1_200_000, ops);
    expect(quote.status).toBe("PENDING_APPROVAL");
    await deliver(quote.id, "quote.submitted");
    expect(sentTo(address)).toEqual([]);
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).pdfFileId).toBeNull();

    await act(APPROVE, { id: quote.id });
    expect(await deliver(quote.id, "quote.approved")).toBe(1);
    expect(sentTo(address).map((email) => email.subject)).toEqual([`Quote ${quote.number} from Company ${company.slug}`]);
  });

  // Done when 2, with two workers at once: the checksum stays that of the file that is served.
  it("keeps the file of the checksum when two workers make the PDF at the same time", async () => {
    const quote = await sent(await customer(null));
    renders.vary = true;
    let release!: () => void;
    renders.gate = new Promise((resolve) => (release = resolve));
    try {
      // The first worker renders and waits; the second renders, writes and names its file first.
      const slow = quotePdf(company.id, quote.id, new Date());
      await vi.waitFor(() => expect(renders.gate).toBeNull());
      const fast = await quotePdf(company.id, quote.id, new Date());
      release();
      const late = await slow;

      const pdf = await stored(quote.id);
      expect(pdf.downloaded).toBe(pdf.checksum);
      expect(sha256(fast.content)).toBe(pdf.checksum);
      expect(sha256(late.content)).toBe(pdf.checksum);
      expect(late.file.id).toBe(fast.file.id);
    } finally {
      renders.vary = false;
      release();
    }
  });

  it("gets its PDF but no email when it was revised before the worker came (#571)", async () => {
    const address = `late-${Date.now()}@customer.example`;
    const quote = await sent(await customer(address));
    const revision = await act(REVISE, { id: quote.id });
    expect(revision.revision).toBe(2);
    await deliver(quote.id, "quote.submitted");
    expect(sentTo(address)).toHaveLength(0);
    const pdf = await stored(quote.id);
    expect(pdf.downloaded).toBe(pdf.checksum);
    expect(await textOf(pdf.content)).toContain(`Quote ${quote.number}`);
  });

  it("gets its PDF without an email of the customer, and sends nothing", async () => {
    const quote = await sent(await customer(null));
    const before = mail().sent.length;
    await deliver(quote.id, "quote.submitted");
    expect(mail().sent.length).toBe(before);
    const pdf = await stored(quote.id);
    expect(pdf.downloaded).toBe(pdf.checksum);
  });
});

describe("a company whose closing is cancelled (#571)", () => {
  it("gets the PDFs of the quotes it skipped while closing, and sends no email", async () => {
    const address = `closing-${Date.now()}@customer.example`;
    const quote = await sent(await customer(address));
    await owner.tenant.update({ where: { id: company.id }, data: { status: "closing" } });
    try {
      await deliver(quote.id, "quote.submitted");
    } finally {
      await owner.tenant.update({ where: { id: company.id }, data: { status: "active" } });
    }
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).pdfFileId).toBeNull();

    const before = mail().sent.length;
    await makeSkippedQuotePdfs({ id: newId(), type: "tenant.closure_cancelled", tenantId: company.id, occurredAt: new Date(), entity: { type: "tenant", id: company.id }, data: {} });
    const pdf = await stored(quote.id);
    expect(pdf.downloaded).toBe(pdf.checksum);
    expect(await textOf(pdf.content)).toContain(`Quote ${quote.number}`);
    expect(mail().sent.length).toBe(before);
    expect(sentTo(address)).toHaveLength(0);
  });
  it("is what the worker runs when a closing is cancelled", () => {
    const handlers = new Map<string, unknown>();
    registerQuoteHandlers({ on: (type: string, handler: unknown) => void handlers.set(type, handler) } as unknown as EventBus);
    expect(handlers.get("tenant.closure_cancelled")).toBe(makeSkippedQuotePdfs);
  });
});

describe("an accepted quote", () => {
  it("goes back to the customer with the PDF they accepted", async () => {
    const address = `accepted-${Date.now()}@customer.example`;
    const quote = await sent(await customer(address));
    await deliver(quote.id, "quote.submitted");
    await act(ACCEPT, { id: quote.id, note: "Agreed by phone." });
    expect(await deliver(quote.id, "quote.accepted")).toBe(1);

    const [, accepted] = sentTo(address);
    expect(accepted.subject).toBe(`You accepted quote ${quote.number}`);
    expect(accepted.text).toContain(`thank you for accepting quote ${quote.number} from Company ${company.slug} for $250.00.`);
    expect(sha256(accepted.attachments![0].content)).toBe((await stored(quote.id)).checksum);

    // Delivered again, it sends nothing more (#571).
    handled.clear();
    await deliver(quote.id, "quote.submitted");
    expect(await deliver(quote.id, "quote.accepted")).toBe(1);
    expect(sentTo(address)).toHaveLength(2);
  });
});

describe("the look of the company", () => {
  it("puts the display name and the logo on the PDF and in the email, and keeps the legal name on the PDF", async () => {
    const logoKey = `${company.id}/logos/${newId()}.png`;
    await fileStore().write({ key: logoKey, content: new Uint8Array(PNG), contentType: "image/png" });
    const logoId = newId();
    await owner.fileObject.create({
      data: { id: logoId, tenantId: company.id, storageKey: logoKey, name: "logo.png", mimeType: "image/png", sizeBytes: BigInt(PNG.length), scanState: "clean", uploadedByType: "member" },
    });
    await owner.tenantBranding.create({ data: { id: newId(), tenantId: company.id, displayName: "Quincy Plumbing", logoFileId: logoId } });
    try {
      const address = `brand-${Date.now()}@customer.example`;
      const quote = await sent(await customer(address));
      await deliver(quote.id, "quote.submitted");
      const [email] = sentTo(address);
      expect(email.subject).toBe(`Quote ${quote.number} from Quincy Plumbing`);
      expect(email.fromName).toBe("Quincy Plumbing");
      const text = await textOf((await stored(quote.id)).content);
      expect(text).toContain("Quincy Plumbing");
      expect(text).toContain(`Company ${company.slug}`);
    } finally {
      await owner.tenantBranding.deleteMany({ where: { tenantId: company.id } });
    }
  });

  // A logo is checked only by its first bytes and size. react-pdf leaves out a picture it cannot draw, so a damaged logo
  // does not stop the PDFs and emails of the company.
  it("makes the PDF without the logo when the logo is damaged", async () => {
    // The first bytes of a PNG, as the check of an upload reads them, and then nothing a picture can be drawn from.
    const damaged = new Uint8Array([...PNG.subarray(0, 16), ...new Uint8Array(64).fill(7)]);
    const logoKey = `${company.id}/logos/${newId()}.png`;
    await fileStore().write({ key: logoKey, content: damaged, contentType: "image/png" });
    const logoId = newId();
    await owner.fileObject.create({
      data: { id: logoId, tenantId: company.id, storageKey: logoKey, name: "logo.png", mimeType: "image/png", sizeBytes: BigInt(damaged.length), scanState: "clean", uploadedByType: "member" },
    });
    await owner.tenantBranding.create({ data: { id: newId(), tenantId: company.id, displayName: "Broken Logo Plumbing", logoFileId: logoId } });
    try {
      const address = `broken-logo-${Date.now()}@customer.example`;
      const quote = await sent(await customer(address));
      await deliver(quote.id, "quote.submitted");
      expect(sentTo(address)).toHaveLength(1);
      const pdf = await stored(quote.id);
      expect(pdf.downloaded).toBe(pdf.checksum);
      expect(await textOf(pdf.content)).toContain("Broken Logo Plumbing");
    } finally {
      await owner.tenantBranding.deleteMany({ where: { tenantId: company.id } });
    }
  });

  it("puts a legal name with a line break on one line in the subject and the sender name", async () => {
    const legalName = `Company ${company.slug}`;
    await owner.tenant.update({ where: { id: company.id }, data: { legalName: "Quincy\r\nBcc: other@evil.example" } });
    try {
      const address = `header-${Date.now()}@customer.example`;
      const quote = await sent(await customer(address));
      await deliver(quote.id, "quote.submitted");
      const [email] = sentTo(address);
      expect(email.subject).toBe(`Quote ${quote.number} from Quincy Bcc: other@evil.example`);
      expect(email.fromName).toBe("Quincy Bcc: other@evil.example");
    } finally {
      await owner.tenant.update({ where: { id: company.id }, data: { legalName } });
    }
  });
});
