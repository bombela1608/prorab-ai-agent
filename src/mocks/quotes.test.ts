import { beforeEach, describe, expect, it } from "vitest";
import { execute, parse } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// PILOT-F4: alpha has example quotes in every view of the list, filtered by status like the server.

const context = (): GraphQLContext => ({ requestId: "t", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null });

async function quotes(status?: string[]) {
  const result = await execute({
    schema: mockStaffSchema,
    document: parse("query ($status: [QuoteStatus!]) { quotes(status: $status) { totalCount nodes { number revision status validUntil customer { displayName } total { amount } } } }"),
    variableValues: { status },
    contextValue: context(),
  });
  expect(result.errors).toBeUndefined();
  return (result.data as { quotes: { totalCount: number; nodes: { number: string; revision: number; status: string; validUntil: string; customer: { displayName: string } }[] } }).quotes;
}

beforeEach(() => resetMock());

describe("the example quotes of alpha", () => {
  it("fill each view of the list", async () => {
    for (const status of [["DRAFT", "SENT"], ["PENDING_APPROVAL"], ["ACCEPTED"], ["DECLINED", "EXPIRED", "SUPERSEDED", "WITHDRAWN"]]) {
      const found = await quotes(status);
      expect(found.totalCount, status.join()).toBeGreaterThan(0);
      expect(found.nodes.every((quote) => status.includes(quote.status))).toBe(true);
    }
  });

  it("have a customer, a last day, and a replaced quote with its second revision under the same number", async () => {
    const all = (await quotes()).nodes;
    expect(all.every((quote) => quote.customer.displayName && /^\d{4}-\d{2}-\d{2}$/.test(quote.validUntil))).toBe(true);
    const replaced = all.find((quote) => quote.status === "SUPERSEDED");
    expect(all.find((quote) => quote.number === replaced?.number && quote.revision === 2)?.status).toBe("SENT");
  });
});

const SAVE = `mutation ($id: ID, $input: QuoteInput!, $version: Int) {
  quoteSave(id: $id, input: $input, version: $version) { quote { id version status lines { description total { amount } } total { amount } } errors { code reason } }
}`;

async function run(query: string, variables: Record<string, unknown>) {
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: context() });
  expect(result.errors).toBeUndefined();
  return result.data as Record<string, { quote: { id: string; version: number; lines: { description: string; total: { amount: string } }[]; total: { amount: string } } | null; errors: { code: string; reason: string | null }[] }>;
}

describe("quoteSave of the mock (PILOT-F4.2)", () => {
  async function aDraft() {
    const draft = (await run("{ quotes(status: [DRAFT]) { nodes { id version customer { id } location { id } lines { catalogItem { id } } } } }", {})) as unknown as {
      quotes: { nodes: { id: string; version: number; customer: { id: string }; location: { id: string }; lines: { catalogItem: { id: string } }[] }[] };
    };
    return draft.quotes.nodes[0];
  }

  it("prices the lines of a draft like an order and counts the version up", async () => {
    const draft = await aDraft();
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: draft.lines[0].catalogItem.id, quantity: "2", unitPrice: { amount: "10000", currency: "USD" } }] };
    const saved = (await run(SAVE, { id: draft.id, input, version: draft.version })).quoteSave;
    expect(saved.errors).toEqual([]);
    expect(saved.quote?.version).toBe(draft.version + 1);
    expect(saved.quote?.lines.map((line) => line.total.amount)).toEqual(["20000"]);
  });

  it("refuses an old version with the quote as it is now, so the editor can ask", async () => {
    const draft = await aDraft();
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: draft.lines[0].catalogItem.id, quantity: "1" }] };
    await run(SAVE, { id: draft.id, input, version: draft.version });
    const late = (await run(SAVE, { id: draft.id, input: { ...input, lines: [{ ...input.lines[0], quantity: "3" }] }, version: draft.version })).quoteSave;
    expect(late.errors).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
    expect(late.quote?.version).toBe(draft.version + 1);
  });
});

describe("sending and revising in the mock (PILOT-F4.3)", () => {
  const STEP = (name: string) => `mutation ($id: ID!, $version: Int) { ${name}(id: $id, version: $version) { quote { id number revision status sentAt version } errors { code reason } } }`;

  async function draftWith(role: "Owner" | "Operations", unitCents: string) {
    const ctx = { ...context(), session: mockSession("alpha", role) };
    const listed = await execute({ schema: mockStaffSchema, document: parse("{ quotes(status: [DRAFT]) { nodes { id version customer { id } location { id } lines { catalogItem { id basePrice { amount } } } } } }"), contextValue: ctx });
    const draft = (listed.data as { quotes: { nodes: { id: string; version: number; customer: { id: string }; location: { id: string }; lines: { catalogItem: { id: string; basePrice: { amount: string } } }[] }[] } }).quotes.nodes[0];
    const item = draft.lines[0].catalogItem;
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: item.id, quantity: "1", unitPrice: { amount: unitCents === "list" ? item.basePrice.amount : unitCents, currency: "USD" } }] };
    const saved = await execute({ schema: mockStaffSchema, document: parse(SAVE), variableValues: { id: draft.id, input, version: draft.version }, contextValue: ctx });
    const quote = (saved.data as { quoteSave: { quote: { id: string; version: number } } }).quoteSave.quote;
    const send = async (name: string, id = quote.id, version?: number) =>
      ((await execute({ schema: mockStaffSchema, document: parse(STEP(name)), variableValues: { id, version }, contextValue: ctx })).data as Record<string, { quote: { id: string; number: string; revision: number; status: string; sentAt: string | null; version: number }; errors: unknown[] }>)[name];
    return { quote, send, list: item.basePrice.amount };
  }

  it("sends within the limits of the author and asks for an approval above them", async () => {
    const owner = await draftWith("Owner", "1");
    const sent = await owner.send("quoteSubmit", owner.quote.id, owner.quote.version);
    expect(sent.quote.status).toBe("SENT");
    expect(sent.quote.sentAt).not.toBeNull();

    resetMock();
    const cheap = await draftWith("Operations", "1");
    expect((await cheap.send("quoteSubmit")).quote.status).toBe("PENDING_APPROVAL");
    resetMock();
    const listed = await draftWith("Operations", "list");
    expect((await listed.send("quoteSubmit")).quote.status).toBe("SENT");
  });

  it("revises a sent quote into a new draft with the same number and the next revision", async () => {
    const owner = await draftWith("Owner", "list");
    const sent = await owner.send("quoteSubmit");
    const next = await owner.send("quoteRevise", sent.quote.id);
    expect(next.quote).toMatchObject({ number: sent.quote.number, revision: sent.quote.revision + 1, status: "DRAFT" });
    expect((await quotes(["SUPERSEDED"])).nodes.some((quote) => quote.number === sent.quote.number && quote.revision === sent.quote.revision)).toBe(true);
  });
});

describe("withdrawing in the mock (PILOT-F4.3)", () => {
  it("withdraws a quote that waits for approval", async () => {
    const waiting = (await execute({ schema: mockStaffSchema, document: parse("{ quotes(status: [PENDING_APPROVAL]) { nodes { id version } } }"), contextValue: context() })).data as { quotes: { nodes: { id: string; version: number }[] } };
    const quote = waiting.quotes.nodes[0];
    const result = await run("mutation ($id: ID!, $version: Int) { quoteWithdraw(id: $id, version: $version) { quote { id version status lines { description total { amount } } total { amount } } errors { code reason } } }", quote);
    expect((result.quoteWithdraw.quote as unknown as { status: string }).status).toBe("WITHDRAWN");
  });
});

describe("approving and accepting by phone in the mock (PILOT-F4.3)", () => {
  const as = (role: "Owner" | "Admin" | "Operations") => ({ ...context(), session: mockSession("alpha", role) });
  const QUOTE = "quote { id status sentAt acceptedAt acceptedName acceptedNote approval { decision comment decidedBy { name } approvers { name } } }";
  async function call(role: "Owner" | "Admin" | "Operations", query: string, variables: Record<string, unknown>) {
    const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: as(role) });
    expect(result.errors).toBeUndefined();
    return Object.values(result.data as Record<string, { quote: Record<string, unknown> & { approval: Record<string, unknown> | null }; errors: { code: string; reason: string | null }[] }>)[0];
  }
  /** A quote of operations below the price list, which waits for an approval. */
  async function waiting() {
    const listed = await execute({ schema: mockStaffSchema, document: parse("{ quotes(status: [DRAFT]) { nodes { id version customer { id } location { id } lines { catalogItem { id } } } } }"), contextValue: as("Operations") });
    const draft = (listed.data as { quotes: { nodes: { id: string; version: number; customer: { id: string }; location: { id: string }; lines: { catalogItem: { id: string } }[] }[] } }).quotes.nodes[0];
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: draft.lines[0].catalogItem.id, quantity: "1", unitPrice: { amount: "1", currency: "USD" } }] };
    // A new draft, so its author is operations.
    const saved = await call("Operations", `mutation ($input: QuoteInput!) { quoteSave(input: $input) { ${QUOTE} errors { code reason } } }`, { input });
    return call("Operations", `mutation ($id: ID!) { quoteSubmit(id: $id) { ${QUOTE} errors { code reason } } }`, { id: saved.quote.id });
  }

  it("names who may approve, refuses the author, and sends the quote once approved", async () => {
    const pending = await waiting();
    expect(pending.quote.status).toBe("PENDING_APPROVAL");
    expect(pending.quote.approval).toMatchObject({ decision: null, approvers: [{ name: "Sam Ortiz" }] });
    const own = await call("Operations", `mutation ($id: ID!) { quoteApprove(id: $id) { ${QUOTE} errors { code reason } } }`, { id: pending.quote.id });
    expect(own.errors).toEqual([{ code: "GUARD_FAILED", reason: "own_quote" }]);
    const approved = await call("Admin", `mutation ($id: ID!) { quoteApprove(id: $id) { ${QUOTE} errors { code reason } } }`, { id: pending.quote.id });
    expect(approved.errors).toEqual([]);
    expect(approved.quote).toMatchObject({ status: "SENT", sentAt: expect.any(String), approval: { decision: "APPROVED", approvers: [] } });
  });

  it("sends a quote back to its author with the comment, which is needed", async () => {
    const pending = await waiting();
    const REJECT = `mutation ($id: ID!, $comment: String!) { quoteReject(id: $id, comment: $comment) { ${QUOTE} errors { code reason } } }`;
    expect((await call("Admin", REJECT, { id: pending.quote.id, comment: "  " })).errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const back = await call("Admin", REJECT, { id: pending.quote.id, comment: " Keep the discount within 10%. " });
    expect(back.quote).toMatchObject({ status: "DRAFT", approval: { decision: "REJECTED", comment: "Keep the discount within 10%." } });
  });

  it("records an acceptance by phone with its note, and only for a sent quote", async () => {
    const sent = (await quotes(["SENT"])).nodes[0] as unknown as { number: string };
    const listed = await execute({ schema: mockStaffSchema, document: parse("{ quotes(status: [SENT]) { nodes { id number } } }"), contextValue: context() });
    const id = (listed.data as { quotes: { nodes: { id: string; number: string }[] } }).quotes.nodes.find((quote) => quote.number === sent.number)!.id;
    const ACCEPT = `mutation ($id: ID!, $note: String!) { quoteAccept(id: $id, note: $note) { ${QUOTE} errors { code reason } } }`;
    expect((await call("Owner", ACCEPT, { id, note: "" })).errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const accepted = await call("Owner", ACCEPT, { id, note: "Called on Monday, agreed to the total." });
    expect(accepted.quote).toMatchObject({ status: "ACCEPTED", acceptedAt: expect.any(String), acceptedName: null, acceptedNote: "Called on Monday, agreed to the total." });
    expect((await call("Owner", ACCEPT, { id, note: "Again." })).errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });
});
