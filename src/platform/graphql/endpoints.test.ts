import { describe, expect, it } from "vitest";
import type { RequestContext } from "@/platform/context";
import { newId } from "@/platform/ids";
import { withRequestId } from "@/platform/request";
import { accountGraphQL, staffGraphQL } from "./endpoints";
import { createGraphQLServer } from "./server";
import { staffSchema } from "./staff/schema";

const STAFF_URL = "http://localhost/t/alpha/graphql";

function post(url: string, query: string, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ query }),
  });
}

async function answer(response: Response) {
  const body = (await response.json()) as { data?: unknown; errors?: { message: string; extensions: Record<string, unknown> }[] };
  return { body, requestId: response.headers.get("X-Request-Id") };
}

// A server with a signed-in person, as MVP-B4 will make it. Until then only tests have one.
const signedIn: RequestContext = {
  tenantId: newId(),
  actor: { type: "member", id: newId() },
  requestId: newId(),
  now: new Date(),
  can: () => true,
};
const server = createGraphQLServer({ schema: staffSchema, endpoint: "/t/:slug/graphql", authenticate: async () => signedIn });
const signedInStaff = withRequestId((request: Request) => server.handleRequest(request, {}));

describe("GraphQL endpoints over HTTP", () => {
  it("answer every staff operation with UNAUTHENTICATED until sign-in exists", async () => {
    const { body, requestId } = await answer(await staffGraphQL(post(STAFF_URL, "{ tenant { id } }")));
    expect(requestId).toBeTruthy();
    expect(body.errors).toEqual([
      expect.objectContaining({ extensions: { code: "UNAUTHENTICATED", requestId } }),
    ]);
  });

  it("answer every account operation with UNAUTHENTICATED until sign-in exists", async () => {
    const { body } = await answer(await accountGraphQL(post("http://localhost/account/graphql", "{ account { id } }")));
    expect(body.errors?.[0].extensions.code).toBe("UNAUTHENTICATED");
  });

  it("keep a request id that the caller sends as a UUID", async () => {
    const sent = newId();
    const { requestId } = await answer(await staffGraphQL(post(STAFF_URL, "{ tenant { id } }", { "X-Request-Id": sent })));
    expect(requestId).toBe(sent);
  });

  it("answer an operation that is not built with NOT_IMPLEMENTED", async () => {
    const { body, requestId } = await answer(await signedInStaff(post(STAFF_URL, "{ locations { totalCount } }")));
    expect(body.errors).toEqual([expect.objectContaining({ extensions: { code: "NOT_IMPLEMENTED", requestId } })]);
  });

  it("refuse a mutation without Idempotency-Key with VALIDATION", async () => {
    const mutation = 'mutation { locationArchive(id: "1") { errors { code } } }';
    const without = await answer(await signedInStaff(post(STAFF_URL, mutation)));
    expect(without.body.errors?.[0].extensions.code).toBe("VALIDATION");
    const withKey = await answer(await signedInStaff(post(STAFF_URL, mutation, { "Idempotency-Key": newId() })));
    expect(withKey.body.errors?.[0].extensions.code).toBe("NOT_IMPLEMENTED");
  });

  it("answer an unknown field with VALIDATION", async () => {
    const { body } = await answer(await signedInStaff(post(STAFF_URL, "{ nothingHere }")));
    expect(body.errors?.[0].extensions.code).toBe("VALIDATION");
  });
});
