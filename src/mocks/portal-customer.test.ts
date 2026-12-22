import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockPortalCustomer, mockPortalSchema, resetMock } from "./api";
import { MOCK_SIGN_IN_CODE, mockSignInToken } from "./portal-customer";

// The mock of a customer's sign-in and own records in the portal (PILOT-F6 on the contract of PILOT-B7, #662).

const ALPHA = "http://alpha.localhost:3000/";
const OTHER = "http://beta.localhost:3000/";
const TERMS = "2026-07";
const request = (url = ALPHA) => new Request(url, { headers: { host: new URL(url).host } });

/** Signs in with the code and returns the session of the answer. */
function signIn(email: string, extra: Record<string, unknown> = {}) {
  expect(mockPortalCustomer.requestSignIn(request(), { email }).status).toBe(202);
  return mockPortalCustomer.confirmSignIn(request(), { email, code: MOCK_SIGN_IN_CODE, terms_version: TERMS, ...extra });
}

/** Runs a portal operation on the host of `url`, with the session of the cookie on the host of alpha. */
async function run(query: string, session: string | null | undefined, variables: Record<string, unknown> = {}, url = ALPHA) {
  const contextValue: GraphQLContext = { requestId: "test", request: request(url), session: mockPortalCustomer.sessionOf(request(), session ?? null), idempotencyKey: null };
  const result = await execute({ schema: mockPortalSchema, document: parse(query), variableValues: variables, contextValue });
  // The code of a top-level error is that of the AppError behind it, as the endpoint and the pages read it.
  const code = (result.errors?.[0]?.originalError as { code?: string } | undefined)?.code ?? null;
  return { ...(JSON.parse(JSON.stringify(result)) as { data?: Record<string, any> }), code }; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of many shapes
}

beforeEach(() => resetMock());

describe("sign-in of a customer in the mock", () => {
  it("refuses a wrong code, then signs a known customer in with the right one, once", () => {
    mockPortalCustomer.requestSignIn(request(), { email: "maria@example.com" });
    const wrong = mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: "000000", terms_version: TERMS });
    expect(wrong).toMatchObject({ status: 400, body: { code: "VALIDATION", reason: "code_invalid" } });
    const right = mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: MOCK_SIGN_IN_CODE, terms_version: TERMS });
    expect(right).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(right.session).toBeTruthy();
    expect(mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: MOCK_SIGN_IN_CODE, terms_version: TERMS }).status).toBe(400);
  });

  it("refuses the code after 5 wrong ones, and asks for the terms", () => {
    mockPortalCustomer.requestSignIn(request(), { email: "maria@example.com" });
    expect(mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: MOCK_SIGN_IN_CODE })).toMatchObject({ status: 400, body: { errors: [{ field: "terms_version" }] } });
    for (let attempt = 0; attempt < 5; attempt += 1) mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: "111111", terms_version: TERMS });
    expect(mockPortalCustomer.confirmSignIn(request(), { email: "maria@example.com", code: MOCK_SIGN_IN_CODE, terms_version: TERMS })).toMatchObject({ status: 400, body: { reason: "code_invalid" } });
  });

  it("asks a new customer for a name, and keeps the link good until then", () => {
    const email = "new-ana@example.com";
    mockPortalCustomer.requestSignIn(request(), { email });
    const token = mockSignInToken(email);
    expect(mockPortalCustomer.confirmSignIn(request(), { token, terms_version: TERMS })).toMatchObject({ status: 400, body: { reason: "required", errors: [{ field: "display_name" }] } });
    expect(mockPortalCustomer.confirmSignIn(request(), { token, terms_version: TERMS, display_name: "Ana Novak" }).status).toBe(200);
  });

  it("answers 400 for a wrong email and 404 off the host of a company", () => {
    expect(mockPortalCustomer.requestSignIn(request(), { email: "no" })).toMatchObject({ status: 400, body: { errors: [{ field: "email" }] } });
    expect(mockPortalCustomer.requestSignIn(request("http://localhost:3000/"), { email: "maria@example.com" }).status).toBe(404);
  });
});

describe("own records of a signed-in customer in the mock", () => {
  it("answers UNAUTHENTICATED without a session, and on the host of another company", async () => {
    const { session } = signIn("maria@example.com");
    expect((await run("{ profile { displayName } }", null)).code).toBe("UNAUTHENTICATED");
    expect((await run("{ profile { displayName } }", session, {}, OTHER)).code).toBe("UNAUTHENTICATED");
  });

  it("refuses the records of another company to a session of this one, even when the customer has an account there", async () => {
    // Maria signs in at beta, so beta's store has her account. A session that names her beta account but
    // belongs to alpha must still not read beta's records: the resolvers check the company of the session.
    const beta = request(OTHER);
    mockPortalCustomer.requestSignIn(beta, { email: "maria@example.com" });
    const { session: cookie } = mockPortalCustomer.confirmSignIn(beta, { email: "maria@example.com", code: MOCK_SIGN_IN_CODE, terms_version: TERMS });
    const own = mockPortalCustomer.sessionOf(beta, cookie ?? null);
    expect(own).not.toBeNull();
    const query = async (session: GraphQLContext["session"]) => {
      const result = await execute({ schema: mockPortalSchema, document: parse("{ profile { displayName } }"), contextValue: { requestId: "test", request: beta, session, idempotencyKey: null } satisfies GraphQLContext });
      return { name: (result.data?.profile as { displayName?: string } | null | undefined)?.displayName ?? null, code: (result.errors?.[0]?.originalError as { code?: string } | undefined)?.code ?? null };
    };
    expect(await query(own)).toEqual({ name: "Maria Perez", code: null });
    expect(await query({ ...own!, tenantId: "01960000-0000-7000-8000-00000000a000" })).toEqual({ name: null, code: "UNAUTHENTICATED" });
  });

  it("gives a known customer their orders, one order, quotes and unpaid invoices; nothing to move, cancel or pay yet", async () => {
    const { session } = signIn("maria@example.com");
    const orders = (await run("{ orders { nodes { id number cancellation { rule } appointments { canReschedule } } totalCount } }", session)).data!.orders;
    expect(orders.totalCount).toBe(3);
    expect(orders.nodes[0]).toMatchObject({ number: "SO-512", cancellation: { rule: "ASK" }, appointments: [{ canReschedule: false }] });
    expect((await run("query($id: ID!) { order(id: $id) { number } }", session, { id: orders.nodes[0].id })).data!.order.number).toBe("SO-512");
    expect((await run("query($id: ID!) { order(id: $id) { number } }", session, { id: "01960000-0000-7000-8000-000000000000" })).data!.order).toBeNull();
    expect((await run("{ quotes { nodes { number status } } }", session)).data!.quotes.nodes.map((quote: { number: string }) => quote.number)).toEqual(["Q-208", "Q-190"]);
    const unpaid = (await run("{ invoices(unpaidOnly: true) { nodes { number isOverdue canPay } } }", session)).data!.invoices.nodes;
    expect(unpaid).toEqual([{ number: "INV-104", isOverdue: true, canPay: false }]);
  });

  it("pages a list with a cursor", async () => {
    const { session } = signIn("maria@example.com");
    const first = (await run("{ orders(first: 2) { nodes { number } pageInfo { hasNextPage endCursor } } }", session)).data!.orders;
    expect(first.pageInfo.hasNextPage).toBe(true);
    const rest = (await run("query($after: String) { orders(first: 2, after: $after) { nodes { number } pageInfo { hasNextPage } } }", session, { after: first.pageInfo.endCursor })).data!.orders;
    expect(rest).toEqual({ nodes: [{ number: "SO-398" }], pageInfo: { hasNextPage: false } });
  });

  it("saves the profile and addresses, and refuses a wrong phone and an address of someone else", async () => {
    const { session } = signIn("maria@example.com");
    const save = "mutation($n: String!, $p: String) { profileSave(displayName: $n, phone: $p) { profile { displayName phone } errors { code reason field } } }";
    expect((await run(save, session, { n: "Maria", p: "12" })).data!.profileSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["phone"] }]);
    expect((await run(save, session, { n: "Maria", p: "(206) 555-0177" })).data!.profileSave.profile).toEqual({ displayName: "Maria", phone: "+12065550177" });

    const address = "mutation($input: SavedAddressInput!) { addressSave(input: $input) { profile { addresses { id label address { line1 } } } errors { code field } } }";
    const place = { line1: "400 Pine St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
    const added = (await run(address, session, { input: { label: "Office", address: place } })).data!.addressSave.profile.addresses;
    expect(added.map((row: { label: string }) => row.label)).toEqual(["Home", "Office"]);
    const { session: other } = signIn("someone@example.com");
    expect((await run(address, other, { input: { id: added[1].id, address: place } })).data!.addressSave.errors).toEqual([{ code: "NOT_FOUND", field: ["input", "id"] }]);
    expect((await run(address, session, { input: { address: { ...place, city: "" } } })).data!.addressSave.errors).toEqual([{ code: "VALIDATION", field: ["input", "address", "city"] }]);
  });

  it("ends the session at sign-out", async () => {
    const { session } = signIn("maria@example.com");
    mockPortalCustomer.signOut(request(), session!);
    expect((await run("{ profile { displayName } }", session)).code).toBe("UNAUTHENTICATED");
  });
});
