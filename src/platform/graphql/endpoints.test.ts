import { describe, expect, it, vi } from "vitest";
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

// A server with a signed-in person, without the session cookie of authenticateStaff.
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
    const { body, requestId } = await answer(await signedInStaff(post(STAFF_URL, "{ evaluationRuns { totalCount } }")));
    expect(body.errors).toEqual([expect.objectContaining({ extensions: { code: "NOT_IMPLEMENTED", requestId } })]);
  });

  it("refuse a mutation without Idempotency-Key with VALIDATION", async () => {
    const mutation = 'mutation { tagSave(name: "Gold") { errors { code } } }';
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

describe("stored operations", () => {
  const text = "query Count { evaluationRuns { totalCount } }";
  const hash = "a".repeat(64);
  const production = createGraphQLServer({
    schema: staffSchema,
    endpoint: "/t/:slug/graphql",
    authenticate: async () => signedIn,
    storedOperations: { [hash]: text },
    onlyStoredOperations: true,
  });
  const productionStaff = withRequestId((request: Request) => production.handleRequest(request, {}));
  const byHash = (sha256Hash: string) =>
    new Request(STAFF_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ extensions: { persistedQuery: { version: 1, sha256Hash } } }),
    });

  it("run a stored operation named by its hash", async () => {
    const { body } = await answer(await productionStaff(byHash(hash)));
    // The operation ran: evaluation runs are not built yet.
    expect(body.errors?.[0].extensions.code).toBe("NOT_IMPLEMENTED");
  });

  it("refuse the text of an operation in production", async () => {
    const { body } = await answer(await productionStaff(post(STAFF_URL, text)));
    expect(body.errors?.[0]).toMatchObject({ message: "Only the stored operations of our pages are accepted.", extensions: { code: "VALIDATION" } });
  });

  it("answer an unknown hash so that the browser can send the text where that is allowed", async () => {
    const { body } = await answer(await productionStaff(byHash("b".repeat(64))));
    expect(body.errors?.[0]).toMatchObject({ message: "PersistedQueryNotFound", extensions: { code: "VALIDATION" } });
  });

  it("accept the text outside production", async () => {
    const { body } = await answer(await signedInStaff(post(STAFF_URL, text)));
    expect(body.errors?.[0].extensions.code).toBe("NOT_IMPLEMENTED");
  });
});

// #142: a subscription at the address of a company without access answered FORBIDDEN, which tells the company exists.
describe("a subscription at the address of another company", () => {
  it("answers NOT_FOUND, as a query does", async () => {
    const elsewhere = createGraphQLServer({ schema: staffSchema, endpoint: "/t/:slug/graphql", authenticate: async () => signedIn, companyOf: async () => newId() });
    const handle = withRequestId((request: Request) => elsewhere.handleRequest(request, {}));
    const response = await handle(
      new Request(STAFF_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ query: "subscription { scheduleChanged { id } }" }),
      }),
    );
    const text = await response.text();
    expect(text).toContain('"code":"NOT_FOUND"');
    expect(text).not.toContain("FORBIDDEN");
  });
});

// CloudWatch keeps each printed line as its own event. Yoga's own logger printed a request over several coloured lines,
// so a search or an alarm on "level":"error" could not find them.
describe("the log of a request", () => {
  it("is one JSON line in the format of log()", async () => {
    const printed: string[] = [];
    const spies = (["log", "info", "debug", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(" "))),
    );
    try {
      const sent = newId();
      await signedInStaff(post(STAFF_URL, "query Plain { evaluationRuns { totalCount } }", { "X-Request-Id": sent }));
      const lines = printed.flatMap((text) => text.split("\n"));
      const processed = lines.find((line) => line.includes("Request processed"));
      expect(processed).toBeDefined();
      for (const line of lines) expect(() => JSON.parse(line), line).not.toThrow();
      expect(JSON.parse(processed!)).toMatchObject({ level: "info", message: "Request processed", requestId: sent, status: 200, errorCount: 1 });
      // The message of an error can hold personal data; the line keeps its path only.
      expect(lines.join("\n")).not.toContain("is not built yet");
      expect(lines.join("\n")).toContain('"path":["evaluationRuns"]');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
