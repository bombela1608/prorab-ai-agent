import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { platformUrl } from "@/platform/hosts";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import { mockPortalSchema } from "./portal";
import type { Answer } from "../../test/staff";

// The mock of the portal for the quote page of a link (PILOT-F4.5): the staff see the link of a sent quote, and the
// portal of its company host opens it and takes one answer, as src/modules/quotes/portal-graphql.ts does.

const json = (result: unknown) => JSON.parse(JSON.stringify(result)) as Answer;

async function staff(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = {
    requestId: "test",
    request: new Request("http://test/"),
    session: mockSession("alpha", "Owner"),
    idempotencyKey: null,
  };
  return json(await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue }));
}

async function portal(link: string, query: string, variables: Record<string, unknown> = {}) {
  const url = new URL(link);
  const request = new Request("http://internal/portal/graphql", { headers: { host: url.host } });
  const token = url.pathname.split("/").at(-1);
  const contextValue: GraphQLContext = { requestId: "test", request, session: null, idempotencyKey: null };
  return json(await execute({ schema: mockPortalSchema, document: parse(query), variableValues: { token, ...variables }, contextValue }));
}

const QUOTE = "query($token: String!) { company { displayName } quoteByToken(token: $token) { number status replacedByToken } }";
const ACCEPT =
  "mutation($token: String!, $name: String!) { quoteAcceptByToken(token: $token, signedName: $name) { quote { status acceptedName } errors { code reason } } }";
const DECLINE = 'mutation($token: String!) { quoteDeclineByToken(token: $token, reason: "Too far") { quote { status } errors { code reason } } }';

/** The link of each example quote of alpha, by status. */
async function links() {
  const nodes = (await staff("{ quotes { nodes { status revision publicUrl } } }")).data!.quotes.nodes as {
    status: string;
    revision: number;
    publicUrl: string | null;
  }[];
  return Object.fromEntries(nodes.map((quote) => [quote.revision === 2 ? "REVISION" : quote.status, quote.publicUrl])) as Record<string, string | null>;
}

beforeEach(() => resetMock());

describe("the portal mock", () => {
  it("gives a sent quote a link on the host of its company, and a draft none", async () => {
    const all = await links();
    expect(all.DRAFT).toBeNull();
    expect(all.PENDING_APPROVAL).toBeNull();
    expect(new URL(all.SENT!).host).toBe(`alpha.${platformUrl().host}`);
    expect(new URL(all.SENT!).pathname).toMatch(/^\/q\/mock\.[0-9a-f-]+$/);
  });

  it("opens the quote of a link with its company, and only on that host", async () => {
    const link = (await links()).SENT!;
    expect((await portal(link, QUOTE)).data).toMatchObject({ company: { displayName: "Alpha Home Services LLC" }, quoteByToken: { status: "SENT" } });
    const beta = link.replace("//alpha.", "//beta.");
    expect((await portal(beta, QUOTE)).data!.quoteByToken).toBeNull();
  });

  it("accepts once with a name, and refuses an empty name", async () => {
    const link = (await links()).SENT!;
    expect((await portal(link, ACCEPT, { name: "  " })).data!.quoteAcceptByToken.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    expect((await portal(link, ACCEPT, { name: " Laura Hill " })).data!.quoteAcceptByToken).toEqual({
      quote: { status: "ACCEPTED", acceptedName: "Laura Hill" },
      errors: [],
    });
    // A second click answers the same; a decline after it is refused.
    expect((await portal(link, ACCEPT, { name: "Laura Hill" })).data!.quoteAcceptByToken.errors).toEqual([]);
    expect((await portal(link, DECLINE)).data!.quoteDeclineByToken.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });

  it("opens no expired quote, and leads a replaced one to its new revision, which it refuses to answer", async () => {
    const all = await links();
    expect((await portal(all.EXPIRED!, QUOTE)).data!.quoteByToken).toBeNull();
    const replaced = (await portal(all.SUPERSEDED!, QUOTE)).data!.quoteByToken;
    expect(replaced.replacedByToken).toBe(new URL(all.REVISION!).pathname.split("/").at(-1));
    expect((await portal(all.SUPERSEDED!, DECLINE)).data!.quoteDeclineByToken.errors).toEqual([{ code: "GUARD_FAILED", reason: "quote_replaced" }]);
  });
});
