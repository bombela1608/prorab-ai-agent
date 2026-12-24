import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { createDatabase } from "@/platform/db";
import { ensureQuotedStage } from "@/modules/crm/commands";
import type { CommandScope } from "@/platform/commands";
import { newId } from "@/platform/ids";
import { openLink } from "@/platform/links";
import { withTenant } from "@/platform/tenancy";
import { QUOTE as QUOTE_FLOW, transition } from "@/platform/transitions";
import { fireDueTimers } from "@/platform/transitions/timers";
import { addDays, dateInZone, endOfDayInZone } from "@/platform/time/zones";
import { QUOTE_SEND_ACTION, QUOTE_VALID_DAYS, VALIDITY_ELAPSED } from "./rules";

// PILOT-B4, first part: drafts, sending within the limits of the author or for an approval, revisions and withdrawing,
// through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";

const QUOTE = "id number revision status version allowedEvents validUntil sentAt approval { id decision comment decidedBy { id } } lead { id status } message subtotal { amount } discount { amount } tax { amount } total { amount currency } customer { id } location { id } createdBy { type id name } lines { id description quantity unitPrice { amount } discount { amount } taxRate total { amount } }";
const SAVE = `mutation($id: ID, $input: QuoteInput!, $version: Int) { quoteSave(id: $id, input: $input, version: $version) { quote { ${QUOTE} } errors { code reason field } } }`;
const SUBMIT = `mutation($id: ID!, $version: Int) { quoteSubmit(id: $id, version: $version) { quote { ${QUOTE} } errors { code reason field } } }`;
const REVISE = `mutation($id: ID!) { quoteRevise(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const WITHDRAW = `mutation($id: ID!, $reason: String) { quoteWithdraw(id: $id, reason: $reason) { quote { ${QUOTE} } errors { code reason field } } }`;
const ONE = `query($id: ID!) { quote(id: $id) { ${QUOTE} } }`;
const LIST = "query($status: [QuoteStatus!], $customerId: ID) { quotes(status: $status, customerId: $customerId) { nodes { id number } totalCount } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const TAX = `mutation($rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: "US", taxCategory: "standard", rate: $rate, validFrom: $validFrom) { errors { code } } }`;
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";
const APPROVE = `mutation($id: ID!) { quoteApprove(id: $id) { quote { ${QUOTE} } errors { code reason field } } }`;
const REJECT = `mutation($id: ID!, $comment: String!) { quoteReject(id: $id, comment: $comment) { quote { ${QUOTE} } errors { code reason field } } }`;
const APPROVALS = "query($open: Boolean, $mine: Boolean) { approvals(open: $open, mine: $mine) { nodes { id subject { type id label } decision approvers { id } requestedBy { id } } totalCount } }";
const DECIDE = "mutation($id: ID!, $decision: ApprovalDecision!, $comment: String) { approvalDecide(id: $id, decision: $decision, comment: $comment) { approvalRequest { id decision comment } errors { code reason field } } }";
const SOURCES = "{ leadSources { id name } }";
const LEAD_SAVE = "mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code } } }";
const LEAD = "query($id: ID!) { lead(id: $id) { status stage { name } customer { id } } }";
const LEAD_LOSE = "mutation($id: ID!, $reason: String!) { leadLose(id: $id, reason: $reason) { errors { code reason } } }";

type Quote = {
  id: string;
  number: string;
  revision: number;
  status: string;
  version: number;
  allowedEvents: string[];
  validUntil: string;
  sentAt: string | null;
  approval: { id: string; decision: string | null; comment: string | null; decidedBy: { id: string } | null } | null;
  lead: { id: string; status: string } | null;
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
  members.founder = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, isOwner: true } })).id;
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

  it("refuses a quote without lines, a past last day, an unknown location, and an unknown lead", async () => {
    const { errors } = await save({ lines: [], validUntil: addDays(today(), -1), locationId: customerId, leadId: customerId });
    expect(errors).toEqual(
      expect.arrayContaining([
        { code: "VALIDATION", reason: "required", field: ["input", "lines"] },
        { code: "VALIDATION", reason: "invalid", field: ["input", "locationId"] },
        { code: "VALIDATION", reason: "invalid", field: ["input", "leadId"] },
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

// PILOT-B4, second part (#413): approvals, the events to the lead, and the end of a sent quote.

async function lead(fields: Record<string, unknown> = {}): Promise<string> {
  const phone = (await run(SOURCES, {})).data!.leadSources.find((source: { name: string }) => source.name === "Phone").id;
  const answer = await run(LEAD_SAVE, { input: { sourceId: phone, contactName: "Lee Lead", contactPhone: "+13125550100", need: "Drain", ownerId: members.ops, ...fields } });
  expect(answer.data!.leadSave.errors).toEqual([]);
  return answer.data!.leadSave.lead.id;
}

const leadNow = async (id: string) => (await run(LEAD, { id })).data!.lead as { status: string; stage: { name: string }; customer: { id: string } | null };

async function sent(input: Record<string, unknown> = {}): Promise<Quote> {
  const quote = await draft(input);
  const answer = await act(SUBMIT, { id: quote.id });
  expect(answer.errors).toEqual([]);
  return answer.quote!;
}

describe("quotes of a lead", () => {
  it("qualifies a new lead when its quote is sent, gives it the customer of the quote, and moves it to Quoted", async () => {
    const leadId = await lead();
    expect((await leadNow(leadId)).status).toBe("NEW");
    const quote = await sent({ leadId });
    expect(quote.lead).toEqual({ id: leadId, status: "QUOTED" });
    expect(await leadNow(leadId)).toEqual({ status: "QUOTED", stage: { name: "Quoted" }, customer: { id: customerId } });
  });

  it("refuses to send the quote of a lead without a need, and keeps it a draft", async () => {
    const leadId = await lead({ need: null });
    const quote = await draft({ leadId });
    const answer = await act(SUBMIT, { id: quote.id });
    expect(answer.errors).toEqual([{ code: "GUARD_FAILED", reason: "need_missing", field: null }]);
    expect(answer.quote!.status).toBe("DRAFT");
    expect((await leadNow(leadId)).status).toBe("NEW");
  });

  it("refuses a lead that is closed or belongs to another customer", async () => {
    const other = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Lead Owner" } })).data!.customerSave.customer.id;
    const theirs = await lead({ customerId: other });
    expect((await save({ leadId: theirs, lines: [{ catalogItemId: drain, quantity: "1" }] })).errors).toEqual([{ code: "VALIDATION", reason: "other_customer", field: ["input", "leadId"] }]);
    const gone = await lead();
    expect((await run(LEAD_LOSE, { id: gone, reason: "Too far" })).data!.leadLose.errors).toEqual([]);
    expect((await save({ leadId: gone, lines: [{ catalogItemId: drain, quantity: "1" }] })).errors).toEqual([{ code: "VALIDATION", reason: "lead_closed", field: ["input", "leadId"] }]);
  });

  // Done when 6, the part of withdrawing: the lead stays quoted until its last sent quote ends.
  it("keeps a lead quoted while one of its quotes is sent, then returns it to Qualified with a task for its owner", async () => {
    const leadId = await lead({ contactName: "Two Quotes" });
    const first = await sent({ leadId });
    const second = await sent({ leadId });
    expect((await act(WITHDRAW, { id: first.id })).quote!.status).toBe("WITHDRAWN");
    expect((await leadNow(leadId)).status).toBe("QUOTED");
    expect(await owner.task.count({ where: { subjectType: "lead", subjectId: leadId } })).toBe(0);
    expect((await act(WITHDRAW, { id: second.id })).quote!.status).toBe("WITHDRAWN");
    expect(await leadNow(leadId)).toMatchObject({ status: "QUALIFIED", stage: { name: "Qualified" } });
    const task = await owner.task.findFirstOrThrow({ where: { subjectType: "lead", subjectId: leadId } });
    expect(task).toMatchObject({ title: `Follow up Two Quotes: quote ${second.number} has ended`, assigneeMembershipId: members.ops, createdByType: "system" });
  });

  it("withdraws the open quotes of a lead that is lost, and leaves the lead lost", async () => {
    const leadId = await lead();
    const quote = await sent({ leadId });
    const waiting = await draft({ leadId });
    expect((await run(LEAD_LOSE, { id: leadId, reason: "Chose another company" })).data!.leadLose.errors).toEqual([]);
    for (const id of [quote.id, waiting.id]) expect((await run(ONE, { id })).data!.quote.status).toBe("WITHDRAWN");
    expect((await leadNow(leadId)).status).toBe("LOST");
  });

  // Done when 4, the date: a sent quote ends at the end of its last day in the time zone of its location.
  it("expires a sent quote after the end of its last day, and returns its lead to Qualified", async () => {
    const leadId = await lead();
    const quote = await sent({ leadId, validUntil: today() });
    const end = endOfDayInZone(today(), ZONE);
    await fireDueTimers(new Date(end.getTime() - 1_000), { tenantId: company.id });
    expect((await run(ONE, { id: quote.id })).data!.quote.status).toBe("SENT");
    await fireDueTimers(new Date(end.getTime() + 1_000), { tenantId: company.id });
    expect((await run(ONE, { id: quote.id })).data!.quote.status).toBe("EXPIRED");
    expect((await leadNow(leadId)).status).toBe("QUALIFIED");
  });
});

describe("approvals", () => {
  const waitingOf = async (login: TestLogin, input: Record<string, unknown> = {}) => {
    const quote = await draft({ customerId: ownCustomers.sam, ...input }, login);
    expect((await act(SUBMIT, { id: quote.id }, login)).quote!.status).toBe("PENDING_APPROVAL");
    return quote;
  };

  it("lists an open request with the members whose limit covers it, tells them, and lets one of them approve", async () => {
    const quote = await waitingOf(logins.sam);
    const open = (await run(APPROVALS, { open: true })).data!.approvals.nodes as { id: string; subject: { id: string; label: string }; approvers: { id: string }[] }[];
    const request = open.find((node) => node.subject.id === quote.id)!;
    expect(request.subject.label).toBe(quote.number);
    expect(request.approvers.map((member) => member.id).sort()).toEqual([members.admin, members.ops, members.founder].sort());
    const told = await owner.notification.findMany({ where: { topic: "approval_needed", subjectType: "quote", subjectId: quote.id, channel: "in_app" } });
    expect(told.map((notice) => notice.recipientId).sort()).toEqual([members.admin, members.ops, members.founder].sort());

    const approved = await act(APPROVE, { id: quote.id }, logins.ops);
    expect(approved.errors).toEqual([]);
    expect(approved.quote).toMatchObject({ status: "SENT", sentAt: expect.any(String), approval: { decision: "APPROVED", decidedBy: { id: members.ops } } });
    expect(await owner.timer.count({ where: { entityType: "quote", entityId: quote.id, event: VALIDITY_ELAPSED } })).toBe(1);
    expect((await run(APPROVALS, { open: true })).data!.approvals.nodes.map((node: { id: string }) => node.id)).not.toContain(request.id);
  });

  it("lets nobody approve their own quote, nor one above their own limit", async () => {
    const own = await draft({ lines: [{ catalogItemId: drain, quantity: "1", unitPrice: usd(5_000) }] }, logins.ops);
    expect((await act(SUBMIT, { id: own.id }, logins.ops)).quote!.status).toBe("PENDING_APPROVAL");
    expect((await act(APPROVE, { id: own.id }, logins.ops)).errors).toEqual([{ code: "GUARD_FAILED", reason: "own_quote", field: null }]);
    const large = await waitingOf(logins.sam, { lines: [{ catalogItemId: drain, quantity: "200" }] });
    expect((await act(APPROVE, { id: large.id }, logins.ops)).errors).toEqual([{ code: "GUARD_FAILED", reason: "above_limit", field: null }]);
    expect((await act(APPROVE, { id: large.id })).quote!.status).toBe("SENT");
  });

  it("needs a comment to reject, and shows it to the author on the draft", async () => {
    const quote = await waitingOf(logins.sam);
    expect((await act(REJECT, { id: quote.id, comment: "  " }, logins.ops)).errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["comment"] }]);
    const rejected = await act(REJECT, { id: quote.id, comment: "Use the list price." }, logins.ops);
    expect(rejected.quote).toMatchObject({ status: "DRAFT", approval: { decision: "REJECTED", comment: "Use the list price." } });
    const seen = (await run(ONE, { id: quote.id }, logins.sam)).data!.quote;
    expect(seen.approval).toMatchObject({ decision: "REJECTED", comment: "Use the list price." });
  });

  it("decides from the list of approvals, and no longer lists the request of a withdrawn quote", async () => {
    const quote = await waitingOf(logins.sam);
    const requestId = (await owner.approvalRequest.findFirstOrThrow({ where: { subjectId: quote.id } })).id;
    const without = (await run(DECIDE, { id: requestId, decision: "REJECTED" }, logins.ops)).data!.approvalDecide;
    expect(without.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["comment"] }]);
    const decided = (await run(DECIDE, { id: requestId, decision: "APPROVED" }, logins.ops)).data!.approvalDecide;
    expect(decided).toEqual({ approvalRequest: { id: requestId, decision: "APPROVED", comment: null }, errors: [] });
    expect((await run(ONE, { id: quote.id })).data!.quote.status).toBe("SENT");

    const withdrawn = await waitingOf(logins.sam);
    expect((await act(WITHDRAW, { id: withdrawn.id }, logins.sam)).quote!.status).toBe("WITHDRAWN");
    const open = (await run(APPROVALS, { open: true })).data!.approvals.nodes.map((node: { subject: { id: string } }) => node.subject.id);
    expect(open).not.toContain(withdrawn.id);
    const mine = (await run(APPROVALS, { mine: true }, logins.ops)).data!.approvals.nodes.map((node: { requestedBy: { id: string } }) => node.requestedBy.id);
    expect(new Set(mine)).toEqual(new Set([members.ops]));
  });

  it("expires a quote at once when it is approved after its last day", async () => {
    const quote = await waitingOf(logins.sam, { validUntil: today() });
    await owner.quote.update({ where: { id: quote.id }, data: { validUntil: new Date(`${addDays(today(), -1)}T00:00:00Z`) } });
    const approved = await act(APPROVE, { id: quote.id }, logins.ops);
    expect(approved.errors).toEqual([]);
    expect(approved.quote).toMatchObject({ status: "EXPIRED", sentAt: expect.any(String) });
  });
});

// Review of #481.

const systemScope = (tx: CommandScope["tx"], actor: CommandScope["actor"] = { type: "system", id: null }): CommandScope => ({ tx, tenantId: company.id, actor, requestId: newId(), now: new Date(), can: () => true });

/** Sends a quote event as the customer would, until the portal of #417 does. */
const asCustomer = (quoteId: string, event: string) => withTenant(company.id, (tx) => transition(systemScope(tx, { type: "customer", id: null }), { workflow: QUOTE_FLOW, id: quoteId }, event));

const DISQUALIFY = "mutation($id: ID!, $reason: String!) { leadDisqualify(id: $id, reason: $reason) { errors { code reason } } }";

describe("review of #481", () => {
  /** A pipeline made before the stage Quoted existed, with these stages as name:status. */
  async function oldPipeline(stages: string[]): Promise<string> {
    const pipelineId = newId();
    await owner.pipeline.create({ data: { id: pipelineId, tenantId: company.id, name: `Old ${pipelineId}` } });
    await owner.pipelineStage.createMany({
      data: stages.map((stage, position) => ({ id: newId(), tenantId: company.id, pipelineId, name: stage.split(":")[0], leadStatus: stage.split(":")[1], position })),
    });
    return pipelineId;
  }
  const stagesOf = async (pipelineId: string) =>
    (await owner.pipelineStage.findMany({ where: { pipelineId }, orderBy: { position: "asc" } })).map((stage) => `${stage.position} ${stage.name}:${stage.leadStatus}`);
  const ensure = (pipelineId: string) => withTenant(company.id, (tx) => ensureQuotedStage(systemScope(tx), pipelineId));

  it("adds the stage Quoted to an older pipeline once: before Won, last without Won, and not where one exists", async () => {
    const withWon = await oldPipeline(["New:new", "Qualified:qualified", "Won:won", "Lost:lost"]);
    await ensure(withWon);
    await ensure(withWon);
    expect(await stagesOf(withWon)).toEqual(["0 New:new", "1 Qualified:qualified", "2 Quoted:quoted", "3 Won:won", "4 Lost:lost"]);
    const withoutWon = await oldPipeline(["New:new", "Quoted:qualified"]);
    await ensure(withoutWon);
    expect(await stagesOf(withoutWon)).toEqual(["0 New:new", "1 Quoted:qualified", "2 Quoted 2:quoted"]);
    const own = await oldPipeline(["New:new", "Offer sent:quoted", "Won:won"]);
    const stage = await ensure(own);
    expect(await stagesOf(own)).toEqual(["0 New:new", "1 Offer sent:quoted", "2 Won:won"]);
    expect(stage.id).toBe((await owner.pipelineStage.findFirstOrThrow({ where: { pipelineId: own, leadStatus: "quoted" } })).id);
  });

  it("keeps approvals in the range of a member limited to another location", async () => {
    const other = newId();
    const first = await owner.location.findUniqueOrThrow({ where: { id: locationId } });
    await owner.location.create({ data: { id: other, tenantId: company.id, name: "North", timeZone: first.timeZone, businessHours: first.businessHours ?? {} } });
    logins.north = await createLogin(owner, "north Quotes");
    members.north = (await addMember(owner, company.id, logins.north, "operations", { locationIds: [other] })).membershipId;
    const quote = await draft({ customerId: ownCustomers.sam }, logins.sam);
    await act(SUBMIT, { id: quote.id }, logins.sam);
    const requestId = (await owner.approvalRequest.findFirstOrThrow({ where: { subjectId: quote.id } })).id;
    const seen = (await run(APPROVALS, {}, logins.north)).data!.approvals.nodes.map((node: { id: string }) => node.id);
    expect(seen).not.toContain(requestId);
    const decided = (await run(DECIDE, { id: requestId, decision: "APPROVED" }, logins.north)).data!.approvalDecide;
    expect(decided).toEqual({ approvalRequest: null, errors: [{ code: "NOT_FOUND", reason: null, field: ["id"] }] });
    expect((await run(APPROVALS, {}, logins.ops)).data!.approvals.nodes.map((node: { id: string }) => node.id)).toContain(requestId);
  });

  it("lets nobody approve a quote they sent for an approval", async () => {
    const quote = await draft({ customerId: ownCustomers.sam }, logins.sam);
    expect((await act(SUBMIT, { id: quote.id }, logins.ops)).quote!.status).toBe("PENDING_APPROVAL");
    expect((await act(APPROVE, { id: quote.id }, logins.ops)).errors).toEqual([{ code: "GUARD_FAILED", reason: "own_quote", field: null }]);
    const open = (await run(APPROVALS, { open: true })).data!.approvals.nodes as { subject: { id: string }; approvers: { id: string }[] }[];
    expect(open.find((node) => node.subject.id === quote.id)!.approvers.map((member) => member.id)).not.toContain(members.ops);
  });

  it("withdraws the open quotes of a lead that is disqualified", async () => {
    const leadId = await lead();
    const quote = await draft({ leadId });
    expect((await run(DISQUALIFY, { id: leadId, reason: "spam" })).data!.leadDisqualify.errors).toEqual([]);
    expect((await run(ONE, { id: quote.id })).data!.quote.status).toBe("WITHDRAWN");
  });

  // Done when 6: a lead has two sent quotes; one is accepted, the other is withdrawn and can no longer be accepted.
  it("withdraws the other sent quote of a lead when one is accepted, and wins the lead", async () => {
    const leadId = await lead();
    const first = await sent({ leadId });
    const second = await sent({ leadId });
    expect((await asCustomer(first.id, "accepted")).ok).toBe(true);
    expect((await run(ONE, { id: second.id })).data!.quote.status).toBe("WITHDRAWN");
    expect((await asCustomer(second.id, "accepted")).ok).toBe(false);
    expect((await leadNow(leadId)).status).toBe("WON");
    expect(await owner.task.count({ where: { subjectType: "lead", subjectId: leadId } })).toBe(0);
  });
});

// PILOT-B4, third part (#414): revisions. Done when 6 is above, with accepting.

const CHAIN = `query($id: ID!) { quote(id: $id) { id status revision supersedes { id status revision } supersededBy { id status revision } } }`;

describe("revisions", () => {
  // Done when 2, prepared: the sent quote keeps the checksum of its PDF; the next revision has none until it is sent.
  it("links the revisions both ways, raises link_version, and leaves the PDF with the sent quote", async () => {
    const quote = await sent();
    await owner.quote.update({ where: { id: quote.id }, data: { pdfChecksum: "sha256:sent" } });
    const next = (await act(REVISE, { id: quote.id })).quote!;
    const [before, after] = await Promise.all([quote.id, next.id].map((id) => owner.quote.findUniqueOrThrow({ where: { id } })));
    expect(before).toMatchObject({ status: "superseded", pdfChecksum: "sha256:sent", linkVersion: 1 });
    expect(after).toMatchObject({ status: "draft", pdfChecksum: null, pdfFileId: null, linkVersion: 2, revision: 2 });
    expect((await run(CHAIN, { id: next.id })).data!.quote).toEqual({ id: next.id, status: "DRAFT", revision: 2, supersedes: { id: quote.id, status: "SUPERSEDED", revision: 1 }, supersededBy: null });
    expect((await run(CHAIN, { id: quote.id })).data!.quote).toMatchObject({ supersedes: null, supersededBy: { id: next.id, status: "DRAFT", revision: 2 } });
    // A sent quote never changes: the superseded one cannot be revised or accepted again.
    expect((await act(REVISE, { id: quote.id })).errors[0].code).toBe("INVALID_TRANSITION");
    expect((await asCustomer(quote.id, "accepted")).ok).toBe(false);
  });
});

// PILOT-B4, fifth part (#416): the customer link of a quote. The rules of links are tested in src/platform/links.
describe("customer link", () => {
  it("is null for a draft, and opens the sent quote on the host of its company", async () => {
    const PUBLIC = "query($id: ID!) { quote(id: $id) { publicUrl } }";
    const unsent = await draft();
    expect((await run(PUBLIC, { id: unsent.id })).data!.quote.publicUrl).toBeNull();
    const quote = await sent();
    const url = new URL((await run(PUBLIC, { id: quote.id })).data!.quote.publicUrl);
    expect(url.hostname.startsWith(`${company.slug}.`)).toBe(true);
    const [, kind, token] = url.pathname.split("/");
    expect(await openLink(company.slug, kind, token, new Date())).toEqual({ tenantId: company.id, kind: "q", recordId: quote.id, ended: false });
  });
});

// PILOT-B4, sixth part (#417, first PR): accepting by phone and the order of an accepted quote. Done when 1, 4 and 5.
describe("acceptance", () => {
  const ACCEPT = `mutation($id: ID!, $note: String!, $version: Int) { quoteAccept(id: $id, note: $note, version: $version) { quote { ${QUOTE} acceptedAt acceptedNote order { id status } } errors { code reason field } } }`;
  const atTime = (now: Date) => (quoteId: string) =>
    withTenant(company.id, (tx) => transition({ ...systemScope(tx, { type: "customer", id: null }), now }, { workflow: QUOTE_FLOW, id: quoteId }, "accepted"));

  it("records an agreement by phone with a note, keeps the member, and makes one requested order with the lines of the quote", async () => {
    const quote = await sent({ lines: [{ catalogItemId: drain, quantity: "2", unitPrice: usd(9_500) }] });
    expect((await act(ACCEPT, { id: quote.id, note: "  " })).errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["note"] }]);
    const accepted = await act(ACCEPT, { id: quote.id, note: "Agreed by phone with Maria, 10:30." });
    expect(accepted.errors).toEqual([]);
    expect(accepted.quote).toMatchObject({ status: "ACCEPTED", acceptedNote: "Agreed by phone with Maria, 10:30.", order: { status: "REQUESTED" } });
    const stored = await owner.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored).toMatchObject({ acceptedNote: "Agreed by phone with Maria, 10:30.", acceptedName: null });
    expect(stored.acceptedAt).not.toBeNull();
    const history = await owner.stateTransition.findFirstOrThrow({ where: { entityId: quote.id, toState: "accepted" } });
    expect(history).toMatchObject({ actorType: "member" });
    const order = await owner.salesOrder.findFirstOrThrow({ where: { quoteId: quote.id }, include: { lines: true } });
    expect(order).toMatchObject({ status: "requested", total: stored.total, customerId: stored.customerId, locationId: stored.locationId });
    expect(order.lines.map((line) => [line.quantity.toString(), line.unitPrice])).toEqual([["2", BigInt(9_500)]]);
  });

  // Done when 1.
  it("makes one order when two people accept the same quote at the same time", async () => {
    const quote = await sent();
    const answers = await Promise.all([act(ACCEPT, { id: quote.id, note: "First call" }), act(ACCEPT, { id: quote.id, note: "Second call" }, logins.ops)]);
    expect(answers.filter((answer) => answer.errors.length === 0)).toHaveLength(1);
    expect(await owner.salesOrder.count({ where: { quoteId: quote.id } })).toBe(1);
  });

  // Review of #541: the database itself refuses a second order of a quote (the partial unique index of
  // 20261220100000_quotes), and no company has two.
  it("cannot hold two orders of one quote", async () => {
    const quote = await sent();
    expect((await act(ACCEPT, { id: quote.id, note: "By phone" })).errors).toEqual([]);
    const order = await owner.salesOrder.findFirstOrThrow({ where: { quoteId: quote.id } });
    const second = { ...order, id: newId(), number: `${order.number}-2`, custom: {} };
    await expect(owner.salesOrder.create({ data: second })).rejects.toMatchObject({ code: "P2002" });
    const twice = await owner.$queryRaw<{ n: bigint }[]>`select count(*) as n from (select 1 from sales_order where quote_id is not null group by tenant_id, quote_id having count(*) > 1) as twice`;
    expect(Number(twice[0].n)).toBe(0);
  });

  it("links the customer of the quote to a lead without one when the lead is won", async () => {
    const leadId = await lead();
    const quote = await sent({ leadId });
    await owner.lead.update({ where: { id: leadId }, data: { customerId: null } });
    expect((await act(ACCEPT, { id: quote.id, note: "By phone" })).errors).toEqual([]);
    expect(await leadNow(leadId)).toMatchObject({ status: "WON", customer: { id: customerId } });
  });

  // Review of #541: the lead first, then its quotes. An acceptance and a lost lead at the same time both end, one after
  // the other, and never wait for each other.
  it("accepts a quote and loses its lead at the same time without a deadlock", async () => {
    for (let round = 0; round < 3; round++) {
      const leadId = await lead();
      const [first, second] = [await sent({ leadId }), await sent({ leadId })];
      const answers = await Promise.all([
        run(ACCEPT, { id: first.id, note: "By phone" }),
        run(LEAD_LOSE, { id: leadId, reason: "Went elsewhere" }),
        run(ACCEPT, { id: second.id, note: "By phone" }),
      ]);
      for (const answer of answers) expect(answer.errors).toBeUndefined();
      const statuses = (await owner.quote.findMany({ where: { leadId }, select: { status: true } })).map((row) => row.status).sort();
      expect(statuses.filter((status) => status === "accepted").length).toBeLessThanOrEqual(1);
    }
  });

  // Done when 4.
  it("refuses a quote accepted after midnight of its last day, even before its timer has run", async () => {
    const quote = await sent({ validUntil: today() });
    const end = endOfDayInZone(today(), ZONE);
    const late = await atTime(new Date(end.getTime() + 60_000))(quote.id);
    expect(late.ok).toBe(false);
    expect(late.ok ? null : late.errors[0]).toMatchObject({ code: "GUARD_FAILED", reason: "quote_expired" });
    expect(await owner.salesOrder.count({ where: { quoteId: quote.id } })).toBe(0);
    expect((await atTime(new Date(end.getTime() - 60_000))(quote.id)).ok).toBe(true);
  });

  it("answers quote_replaced for a revised quote and quote_expired for an ended one", async () => {
    const revised = await sent();
    await act(REVISE, { id: revised.id });
    expect((await act(ACCEPT, { id: revised.id, note: "By phone" })).errors).toEqual([{ code: "GUARD_FAILED", reason: "quote_replaced", field: null }]);
    const ended = await sent();
    await owner.quote.update({ where: { id: ended.id }, data: { status: "expired" } });
    expect((await act(ACCEPT, { id: ended.id, note: "By phone" })).errors).toEqual([{ code: "GUARD_FAILED", reason: "quote_expired", field: null }]);
  });

  // Done when 5.
  it("keeps the order of an accepted quote requested after 49 hours", async () => {
    const quote = await sent();
    expect((await act(ACCEPT, { id: quote.id, note: "By phone" })).errors).toEqual([]);
    const order = await owner.salesOrder.findFirstOrThrow({ where: { quoteId: quote.id } });
    await fireDueTimers(new Date(Date.now() + 49 * 60 * 60 * 1000), { tenantId: company.id });
    expect((await owner.salesOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("requested");
  });

  // PILOT-B10: quote_answered is sent when a quote is accepted, declined or expired.
  it("tells the author when their quote ends without an answer", async () => {
    const quote = await draft({ validUntil: addDays(today(), 1) }, logins.ops);
    expect((await act(SUBMIT, { id: quote.id }, logins.ops)).quote!.status).toBe("SENT");
    const timer = await owner.timer.findFirstOrThrow({ where: { entityType: "quote", entityId: quote.id, event: VALIDITY_ELAPSED } });
    await fireDueTimers(new Date(timer.fireAt.getTime() + 60_000), { tenantId: company.id });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("expired");
    expect(await owner.notification.count({ where: { topic: "quote_answered", subjectId: quote.id, recipientId: members.ops, channel: "in_app" } })).toBe(1);
  });

  it("tells the author when another member takes the agreement", async () => {
    const quote = await draft({}, logins.ops);
    expect((await act(SUBMIT, { id: quote.id }, logins.ops)).quote!.status).toBe("SENT");
    expect((await act(ACCEPT, { id: quote.id, note: "By phone" })).errors).toEqual([]);
    expect(await owner.notification.count({ where: { topic: "quote_answered", subjectId: quote.id, recipientId: members.ops, channel: "in_app" } })).toBe(1);
  });
});
