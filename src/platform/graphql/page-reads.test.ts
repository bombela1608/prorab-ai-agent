import { execute, parse } from "graphql";
import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { countQueries } from "../../../test/count-queries";
import { contextOf, createLogin, createStaffCompany } from "../../../test/staff";

// The layout of a company and its page run their operations one by one in the same request (runOperation in
// src/platform/pages). Since every page is made per request (#50), reads that both ask for are made once.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const TENANT_READ = /FROM "public"\."tenant" WHERE \("public"\."tenant"\."id" = /;

afterAll(async () => {
  await owner.$disconnect();
});

async function setup() {
  const login = await createLogin(owner, "Paula Page");
  const company = await createStaffCompany(owner, login);
  return contextOf(company.id, login);
}

function operation(session: Awaited<ReturnType<typeof setup>>, query: string, pageReads?: Map<string, Promise<unknown>>) {
  const contextValue: GraphQLContext = {
    requestId: newId(),
    request: new Request("http://internal/graphql"),
    session,
    companyId: session.tenantId,
    idempotencyKey: null,
    pageReads,
  };
  return execute({ schema: staffSchema, document: parse(query), contextValue }) as Promise<{ data?: Record<string, { timeZone: string }> | null }>;
}

describe("reads of one page load", () => {
  it("read the company once for the shell and the page", async () => {
    const session = await setup();
    const reads = new Map<string, Promise<unknown>>();
    const { result, count } = await countQueries(async () => [
      await operation(session, "{ tenant { id slug legalName status timeZone currency locale } }", reads),
      await operation(session, "{ tenant { timeZone } }", reads),
    ]);
    expect(result[1].data?.tenant.timeZone).toBe(result[0].data?.tenant.timeZone);
    expect(count.statements.filter((text) => TENANT_READ.test(text))).toHaveLength(1);
  });

  it("read the signed-in member once for the shell and the page", async () => {
    const session = await setup();
    const reads = new Map<string, Promise<unknown>>();
    const { count } = await countQueries(async () => [
      await operation(session, "{ me { id name email status role { key name permissions { permission scope } } } }", reads),
      await operation(session, "{ me { locations { id } } }", reads),
    ]);
    // One transaction reads the member, its role and its locations; the second operation reads nothing.
    expect(count.transactions).toBe(1);
  });

  it("read again on the GraphQL endpoint, where each request stands alone", async () => {
    const session = await setup();
    const { count } = await countQueries(async () => [await operation(session, "{ tenant { timeZone } }"), await operation(session, "{ tenant { timeZone } }")]);
    expect(count.statements.filter((text) => TENANT_READ.test(text))).toHaveLength(2);
  });
});

// #359, items 3 and 7: the numbers on the views of orders and invoices, and the badge of the inbox, ask for `totalCount` alone, and read no rows for it.
describe("numbers on the views", () => {
  const ROW_READ = /^SELECT (?!COUNT)[\s\S]* FROM "public"\."(sales_order|invoice|conversation)"/;

  it("count orders and invoices without reading their rows", async () => {
    const session = await setup();
    const { result, count } = await countQueries(() =>
      operation(
        session,
        "{ toConfirm: orders(filter: { status: [REQUESTED] }, first: 1) { totalCount } open: invoices(status: [OPEN, PARTIALLY_PAID], first: 1) { __typename totalCount } waiting: conversations(filter: { status: [HUMAN_QUEUED] }, first: 1) { totalCount } }",
      ),
    );
    expect(result.data).toMatchObject({ toConfirm: { totalCount: 0 }, open: { totalCount: 0 }, waiting: { totalCount: 0 } });
    expect(count.statements.filter((text) => ROW_READ.test(text))).toEqual([]);
  });

  it("still read the rows when the list asks for them", async () => {
    const session = await setup();
    const { count } = await countQueries(() => operation(session, "{ orders(first: 1) { totalCount nodes { id } } }"));
    expect(count.statements.filter((text) => ROW_READ.test(text)).length).toBeGreaterThan(0);
  });
});
