import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F9: the search mock answers as `search` of PILOT-B10 does, for the search in the top bar.

interface Result {
  subject: { type: string; id: string; label: string };
  detail: string | null;
}

const SEARCH = "query($text: String!) { search(text: $text) { subject { type id label } detail } }";

async function search(text: string, role: RoleName = "Owner"): Promise<Result[]> {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(SEARCH), variableValues: { text }, contextValue });
  if (result.errors) throw result.errors[0];
  return (result.data as { search: Result[] }).search;
}

beforeEach(() => resetMock());

describe("search mock", () => {
  it("finds a customer by the last 4 digits of the phone, with the phone as the second line", async () => {
    const found = await search("0133");
    expect(found).toContainEqual({ subject: { type: "CUSTOMER", id: expect.any(String), label: "Jane Stone" }, detail: "+14155550133" });
  });

  it("answers nothing for a text shorter than 2 characters", async () => {
    expect(await search("J")).toEqual([]);
  });

  it("returns at most 5 of each kind", async () => {
    const found = await search("SO-");
    const orders = found.filter((entry) => entry.subject.type === "SALES_ORDER");
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.length).toBeLessThanOrEqual(5);
  });

  it("finds an invoice by its number", async () => {
    expect((await search("INV-1"))[0]).toMatchObject({ subject: { type: "INVOICE", label: "INV-1" }, detail: expect.any(String) });
  });

  it("finds a quote by its number first, once for a number with a replaced revision, and not for HR", async () => {
    const found = (await search("Q-1008")).filter((entry) => entry.subject.type === "QUOTE");
    expect(found).toEqual([{ subject: { type: "QUOTE", id: expect.any(String), label: "Q-1008" }, detail: expect.any(String) }]);
    expect((await search("Q-1008"))[0].subject.type).toBe("QUOTE");
    expect((await search("Q-1008", "HR")).filter((entry) => entry.subject.type === "QUOTE")).toEqual([]);
  });

  it("finds conversations and leads by name", async () => {
    const types = (await search("Maria Perez")).map((entry) => entry.subject.type);
    expect(types).toEqual(expect.arrayContaining(["LEAD", "CONVERSATION"]));
  });

  it("leaves out the kinds that the role may not read", async () => {
    // HR reads no invoices, orders or conversations.
    const types = new Set((await search("INV-1", "HR")).map((entry) => entry.subject.type));
    expect([...types].filter((type) => ["INVOICE", "SALES_ORDER", "CONVERSATION"].includes(type))).toEqual([]);
  });
});
