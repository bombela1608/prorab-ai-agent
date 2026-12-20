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
