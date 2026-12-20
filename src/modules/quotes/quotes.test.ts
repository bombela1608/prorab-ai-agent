import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { createDatabase } from "@/platform/db";
import { addDays, dateInZone, endOfDayInZone } from "@/platform/time/zones";
import { QUOTE_SEND_ACTION, QUOTE_VALID_DAYS, VALIDITY_ELAPSED } from "./rules";

// PILOT-B4, first part: drafts, sending within the limits of the author or for an approval, revisions and withdrawing,
// through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";

const QUOTE = "id number revision status version allowedEvents validUntil sentAt message subtotal { amount } discount { amount } tax { amount } total { amount currency } customer { id } location { id } createdBy { type id name } lines { id description quantity unitPrice { amount } discount { amount } taxRate total { amount } }";
const SAVE = `mutation($id: ID, $input: QuoteInput!, $version: Int) { quoteSave(id: $id, input: $input, version: $version) { quote { ${QUOTE} } errors { code reason field } } }`;
const SUBMIT = `mutation($id: ID!, $version: Int) { quoteSubmit(id: $id, version: $version) { quote { ${QUOTE} } errors { code reason field } } }`;
const REVISE = `mutation($id: ID!) { quoteRevise(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const WITHDRAW = `mutation($id: ID!, $reason: String) { quoteWithdraw(id: $id, reason: $reason) { quote { ${QUOTE} } errors { code reason field } } }`;
const ONE = `query($id: ID!) { quote(id: $id) { ${QUOTE} } }`;
const LIST = "query($status: [QuoteStatus!], $customerId: ID) { quotes(status: $status, customerId: $customerId) { nodes { id number } totalCount } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const TAX = `mutation($rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: "US", taxCategory: "standard", rate: $rate, validFrom: $validFrom) { errors { code } } }`;
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

type Quote = {
  id: string;
  number: string;
  revision: number;
  status: string;
  version: number;
  allowedEvents: string[];
  validUntil: string;
  sentAt: string | null;
  message: string | null;
  total: { amount: string; currency: string };
  lines: { id: string; description: string; quantity: string; unitPrice: { amount: string }; discount: { amount: string } | null; taxRate: string; total: { amount: string } }[];
  createdBy: { type: string; id: string | null; name: string };
};
type Answer = { quote: Quote | null; errors: { code: string; reason?: string; field?: string[] }[] };

let company: { id: string; slug: string };
let founder: TestLogin;
const logins: Record<string, TestLogin> = {};
const members: Record<string, string> = {};
let locationId: string;
let drain: string;
let customerId: string;
/** The customers of each specialist: a specialist reads only their own. */
const ownCustomers: Record<string, string> = {};

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const run = (query: string, variables: Record<string, unknown>, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const today = () => dateInZone(new Date(), ZONE);

async function save(input: Record<string, unknown>, login: TestLogin = founder, extra: Record<string, unknown> = {}): Promise<Answer> {
  const answer = await run(SAVE, { input: { customerId, locationId, ...input }, ...extra }, login);
  expect(answer.errors).toBeUndefined();
  return answer.data!.quoteSave as Answer;
}

async function draft(input: Record<string, unknown> = {}, login: TestLogin = founder): Promise<Quote> {
  const answer = await save({ lines: [{ catalogItemId: drain, quantity: "1" }], ...input }, login);
  expect(answer.errors).toEqual([]);
  return answer.quote!;
}

async function act(query: string, variables: Record<string, unknown>, login: TestLogin = founder): Promise<Answer> {
  const answer = await run(query, variables, login);
  expect(answer.errors).toBeUndefined();
  return Object.values(answer.data!)[0] as Answer;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Quinn Quotes");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  for (const [name, role] of [["ops", "operations"], ["sam", "specialist"], ["sid", "specialist"], ["admin", "admin"]]) {
    logins[name] = await createLogin(owner, `${name} Quotes`);
    members[name] = (await addMember(owner, company.id, logins[name], role)).membershipId;
  }
  await run(TAX, { rate: "0.1", validFrom: today() });
  drain = (await run(SERVICE, { input: { kind: "SERVICE", name: "Drain cleaning", unit: "visit", durationMinutes: 60, price: usd(10_000) } })).data!.catalogItemSave.catalogItem.id;
  customerId = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Maria Perez" } })).data!.customerSave.customer.id;
  for (const name of ["sam", "sid"]) {
    ownCustomers[name] = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: `Customer of ${name}` } }, logins[name])).data!.customerSave.customer.id;
  }
});

describe("quoteSave", () => {
  it("makes a draft numbered Q-n, priced as an order, valid for 30 days in the time zone of the location", async () => {
    const quote = await draft({ message: "  Thank you for asking.  ", lines: [{ catalogItemId: drain, quantity: "2", discount: usd(1_000) }] });
    expect(quote).toMatchObject({
      number: expect.stringMatching(/^Q-\d+$/),
      revision: 1,
      status: "DRAFT",
      validUntil: addDays(today(), QUOTE_VALID_DAYS),
      sentAt: null,
      message: "Thank you for asking.",
      total: { amount: "20900", currency: "USD" },
      createdBy: { type: "MEMBER", name: "Quinn Quotes" },
    });
    expect(quote.lines).toEqual([
      { id: expect.any(String), description: "Drain cleaning", quantity: "2", unitPrice: { amount: "10000" }, discount: { amount: "1000" }, taxRate: "0.1", total: { amount: "19000" } },
    ]);
    expect(quote.allowedEvents).toEqual(["submitted", "withdrawn"]);
    const next = await draft();
    expect(Number(next.number.slice(2))).toBe(Number(quote.number.slice(2)) + 1);
  });

  it("refuses a quote without lines, a past last day, an unknown location, and a lead for now", async () => {
    const { errors } = await save({ lines: [], validUntil: addDays(today(), -1), locationId: customerId, leadId: customerId });
    expect(errors).toEqual(
      expect.arrayContaining([
        { code: "VALIDATION", reason: "required", field: ["input", "lines"] },
        { code: "VALIDATION", reason: "invalid", field: ["input", "locationId"] },
        { code: "VALIDATION", reason: "not_yet", field: ["input", "leadId"] },
      ]),
    );
    const past = await save({ lines: [{ catalogItemId: drain, quantity: "1" }], validUntil: addDays(today(), -1) });
    expect(past.errors).toEqual([{ code: "VALIDATION", reason: "past", field: ["input", "validUntil"] }]);
  });

  it("changes a draft with its version, but not its customer", async () => {
    const quote = await draft();
    const changed = await save({ lines: [{ catalogItemId: drain, quantity: "3" }], validUntil: addDays(today(), 5) }, founder, { id: quote.id, version: quote.version });
    expect(changed.errors).toEqual([]);
    expect(changed.quote).toMatchObject({ version: quote.version + 1, total: { amount: "33000" }, validUntil: addDays(today(), 5) });
    const stale = await save({ lines: [{ catalogItemId: drain, quantity: "1" }] }, founder, { id: quote.id, version: quote.version });
    expect(stale.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    const other = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Other Person" } })).data!.customerSave.customer.id;
    const moved = await save({ customerId: other, lines: [{ catalogItemId: drain, quantity: "1" }] }, founder, { id: quote.id });
    expect(moved.errors).toEqual([{ code: "VALIDATION", reason: "fixed", field: ["input", "customerId"] }]);
  });
});

describe("quoteSubmit", () => {
  it("sends a quote of the owner at once, freezes it, and ends it at the end of its last day", async () => {
    const quote = await draft({ validUntil: addDays(today(), 3) });
    const { quote: sent, errors } = await act(SUBMIT, { id: quote.id });
    expect(errors).toEqual([]);
    expect(sent).toMatchObject({ status: "SENT", sentAt: expect.any(String) });
    expect(sent!.allowedEvents).toEqual(["accepted", "revised", "withdrawn"]);
    const timer = await owner.timer.findFirstOrThrow({ where: { entityType: "quote", entityId: quote.id, event: VALIDITY_ELAPSED } });
    expect(timer.fireAt).toEqual(endOfDayInZone(addDays(today(), 3), ZONE));
    const frozen = await save({ lines: [{ catalogItemId: drain, quantity: "5" }] }, founder, { id: quote.id });
    expect(frozen.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);
    expect((await act(SUBMIT, { id: quote.id })).errors[0].code).toBe("INVALID_TRANSITION");
  });

  // Done when 3: a unit price 11% below the list, written by operations without any discount, needs an approval.
  it("sends a quote of operations within 10% and 10,000, and asks for an approval above them", async () => {
    const within = await draft({ lines: [{ catalogItemId: drain, quantity: "1", unitPrice: usd(9_000) }] }, logins.ops);
    expect((await act(SUBMIT, { id: within.id }, logins.ops)).quote!.status).toBe("SENT");

    const cheap = await draft({ lines: [{ catalogItemId: drain, quantity: "1", unitPrice: usd(8_900) }] }, logins.ops);
    const asked = await act(SUBMIT, { id: cheap.id }, logins.ops);
    expect(asked.errors).toEqual([]);
    expect(asked.quote).toMatchObject({ status: "PENDING_APPROVAL", sentAt: null });
    const request = await owner.approvalRequest.findFirstOrThrow({ where: { subjectType: "quote", subjectId: cheap.id } });
    expect(request).toMatchObject({ action: QUOTE_SEND_ACTION, decision: null, requestedByType: "member", requestedById: members.ops });
    expect(await owner.timer.count({ where: { entityType: "quote", entityId: cheap.id } })).toBe(0);

    const large = await draft({ lines: [{ catalogItemId: drain, quantity: "100" }] }, logins.ops);
    expect((await act(SUBMIT, { id: large.id }, logins.ops)).quote!.status).toBe("PENDING_APPROVAL");
  });

  it("asks for an approval of every quote of a specialist, and of none of the owner or an admin", async () => {
    const own = await draft({ customerId: ownCustomers.sam }, logins.sam);
    expect((await act(SUBMIT, { id: own.id }, logins.sam)).quote!.status).toBe("PENDING_APPROVAL");
    const generous = await draft({ lines: [{ catalogItemId: drain, quantity: "100", unitPrice: usd(100) }] }, logins.admin);
    expect((await act(SUBMIT, { id: generous.id }, logins.admin)).quote!.status).toBe("SENT");
  });

  // Review of #468: a draft of an admin, sent by operations, keeps the limits of operations.
  it("applies the limits of the member who sends a quote as well as those of its author", async () => {
    const generous = await draft({ lines: [{ catalogItemId: drain, quantity: "1", unitPrice: usd(5_000) }] }, logins.admin);
    expect((await act(SUBMIT, { id: generous.id }, logins.ops)).quote!.status).toBe("PENDING_APPROVAL");
  });

  // Review of #468: a line without a list price is measured against its own quantity times unit price.
  it("counts the discount of a line without a list price", async () => {
    const haul = (await run(SERVICE, { input: { kind: "SERVICE", name: "Haul away", unit: "visit", durationMinutes: 30, price: usd(10_000) } })).data!.catalogItemSave.catalogItem.id;
    await owner.price.deleteMany({ where: { catalogItemId: haul } });
    const line = { catalogItemId: haul, quantity: "1", unitPrice: usd(10_000) };
    const within = await draft({ lines: [{ ...line, discount: usd(1_000) }] }, logins.ops);
    expect((await act(SUBMIT, { id: within.id }, logins.ops)).quote!.status).toBe("SENT");
    const above = await draft({ lines: [{ ...line, discount: usd(2_000) }] }, logins.ops);
    expect((await act(SUBMIT, { id: above.id }, logins.ops)).quote!.status).toBe("PENDING_APPROVAL");
  });

  it("refuses a draft whose last day has passed while it waited", async () => {
    const quote = await draft({ validUntil: today() });
    await owner.quote.update({ where: { id: quote.id }, data: { validUntil: new Date(`${addDays(today(), -1)}T00:00:00Z`) } });
    const { errors } = await act(SUBMIT, { id: quote.id });
    expect(errors).toEqual([{ code: "VALIDATION", reason: "past", field: ["validUntil"] }]);
  });
});

describe("quoteRevise and quoteWithdraw", () => {
  it("revises a sent quote into the next revision, with the same number and lines, and leaves the sent one superseded", async () => {
    const quote = await draft({ lines: [{ catalogItemId: drain, quantity: "2" }] });
    await act(SUBMIT, { id: quote.id });
    const { quote: next, errors } = await act(REVISE, { id: quote.id });
    expect(errors).toEqual([]);
    expect(next).toMatchObject({ number: quote.number, revision: 2, status: "DRAFT", total: quote.total, validUntil: addDays(today(), QUOTE_VALID_DAYS) });
    expect(next!.id).not.toBe(quote.id);
    expect(next!.lines.map((line) => [line.description, line.quantity])).toEqual([["Drain cleaning", "2"]]);
    expect((await run(ONE, { id: quote.id })).data!.quote).toMatchObject({ status: "SUPERSEDED", sentAt: expect.any(String) });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: next!.id } })).supersedesId).toBe(quote.id);
    // A draft cannot be revised: it can still change.
    expect((await act(REVISE, { id: next!.id })).errors[0].code).toBe("INVALID_TRANSITION");
  });

  it("withdraws a draft, a sent quote and one waiting for an approval, whose request then ends", async () => {
    const quote = await draft();
    expect((await act(WITHDRAW, { id: quote.id, reason: "Customer chose another offer." })).quote!.status).toBe("WITHDRAWN");
    const sent = await draft();
    await act(SUBMIT, { id: sent.id });
    expect((await act(WITHDRAW, { id: sent.id })).quote!.status).toBe("WITHDRAWN");
    const waiting = await draft({ customerId: ownCustomers.sam }, logins.sam);
    await act(SUBMIT, { id: waiting.id }, logins.sam);
    expect((await act(WITHDRAW, { id: waiting.id }, logins.sam)).quote!.status).toBe("WITHDRAWN");
    expect((await owner.approvalRequest.findFirstOrThrow({ where: { subjectId: waiting.id } })).expiresAt).not.toBeNull();
    expect((await act(WITHDRAW, { id: quote.id })).errors[0].code).toBe("INVALID_TRANSITION");
  });
});

describe("reading quotes", () => {
  it("shows a specialist only the quotes they wrote", async () => {
    const own = await draft({ customerId: ownCustomers.sid }, logins.sid);
    const others = await draft({ customerId: ownCustomers.sid });
    const seen = (await run(LIST, { customerId: ownCustomers.sid }, logins.sid)).data!.quotes.nodes.map((node: { id: string }) => node.id);
    expect(seen).toContain(own.id);
    expect(seen).not.toContain(others.id);
    expect((await run(ONE, { id: others.id }, logins.sid)).data!.quote).toBeNull();
    const ownerSees = (await run(LIST, { status: ["DRAFT"], customerId: ownCustomers.sid })).data!.quotes.nodes.map((node: { id: string }) => node.id);
    expect(ownerSees).toEqual(expect.arrayContaining([own.id, others.id]));
  });
});
