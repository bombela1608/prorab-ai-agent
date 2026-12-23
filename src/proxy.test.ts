import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// #59: the pages name the file store of the settings that the server runs with, not of the build.
// #50: every page gets a policy with a new nonce, on the request (for Next.js) and on the answer.

const S3_SETTINGS = { FILES_ADAPTER: "s3", FILES_BUCKET: "files-of-this-place", FILES_REGION: "us-east-1", FILES_ENDPOINT: "", FILES_FORCE_PATH_STYLE: "" };
const ORIGIN = "https://files-of-this-place.s3.us-east-1.amazonaws.com";

/** The proxy as a new process loads it, with these settings. */
async function proxyWith(settings: Record<string, string>) {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  vi.resetModules();
  return (await import("./proxy")).proxy;
}

const policyOf = (response: Response) => response.headers.get("Content-Security-Policy");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy", () => {
  it("gives the pages of a company a policy with the file store of the running server", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    const policy = policyOf(proxy(new NextRequest("http://localhost/t/alpha/orders/new")));
    expect(policy).toContain(`connect-src 'self' ${ORIGIN}`);
    expect(policy).toContain(`img-src 'self' data: ${ORIGIN}`);
  });

  it("gives every page a policy with a new nonce, and tells Next.js the same policy", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    const nonces = new Set<string>();
    for (const path of ["/account/sign-in", "/privacy", "/t/alpha", "/t/alpha/work/visit-1"]) {
      const response = proxy(new NextRequest(`http://localhost${path}`));
      const policy = policyOf(response)!;
      const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce, path).toBeTruthy();
      expect(policy, path).not.toContain("'unsafe-inline' 'unsafe-eval'");
      expect(policy, path).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
      // NextResponse.next passes the changed request headers on as x-middleware-request-* headers.
      expect(response.headers.get("x-middleware-request-content-security-policy"), path).toBe(policy);
      nonces.add(nonce!);
    }
    expect(nonces.size).toBe(4);
  });

  it("leaves the chat page and the built files without the policy of the pages", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    const widgetHost = "widget.localhost:3000";
    expect(policyOf(proxy(new NextRequest(`http://${widgetHost}/frame`, { headers: { host: widgetHost } })))).toBeNull();
    expect(policyOf(proxy(new NextRequest("http://localhost/_next/static/chunks/main.js")))).toBeNull();
  });

  // #179: one host check before every request.
  it("answers 404 for a page on the widget host, and for the chat on the application host", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    const on = (host: string, path: string) => proxy(new NextRequest(`http://${host}${path}`, { headers: { host } })).status;
    expect(on("widget.localhost:3000", "/account/sign-in")).toBe(404);
    expect(on("widget.localhost:3000", "/t/alpha/orders")).toBe(404);
    expect(on("widget.localhost:3000", "/frame")).toBe(200);
    expect(on("localhost:3000", "/frame")).toBe(404);
    expect(on("localhost:3000", "/widget.js")).toBe(404);
    expect(on("10.0.1.23:3000", "/health")).toBe(200);
  });

  // PILOT-B4: the portal endpoint answers only on the host of a company, so its company comes from the hostname.
  it("sends /graphql of a company host to the portal route, and answers the route itself with 404 on every host", async () => {
    const proxy = await proxyWith({});
    const portal = proxy(new NextRequest("http://alpha.localhost:3000/graphql"));
    expect(new URL(portal.headers.get("x-middleware-rewrite")!).pathname).toBe("/portal/graphql");
    for (const url of ["http://localhost:3000/portal/graphql", "http://alpha.localhost:3000/portal/graphql", "http://app.localhost:3000/portal/graphql"]) {
      expect(proxy(new NextRequest(url)).status, url).toBe(404);
    }
    // An encoded path names the same route, so it is refused as well (review of #564).
    for (const url of ["http://localhost:3000/%70ortal/graphql", "http://localhost:3000/%2Fportal/graphql", "http://alpha.localhost:3000/Portal%2Fgraphql"]) {
      expect(proxy(new NextRequest(url)).status, url).toBe(404);
    }
    // The application host has no /graphql of its own: it is not sent to the portal.
    expect(proxy(new NextRequest("http://localhost:3000/graphql")).headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("answers the link of a quote on a company host by its page under /portal, with the policy of the pages", async () => {
    const proxy = await proxyWith({});
    const page = proxy(new NextRequest("http://alpha.localhost:3000/q/abc_1.def-2"));
    expect(new URL(page.headers.get("x-middleware-rewrite")!).pathname).toBe("/portal/q/abc_1.def-2");
    expect(policyOf(page)).toContain("script-src");
    const answer = proxy(new NextRequest("http://alpha.localhost:3000/q/abc_1.def-2/answer", { method: "POST" }));
    expect(new URL(answer.headers.get("x-middleware-rewrite")!).pathname).toBe("/portal/q/abc_1.def-2/answer");
    // The page itself, the application host, the demo company and a path that is no token have no such page.
    for (const url of ["http://alpha.localhost:3000/portal/q/abc.def", "http://localhost:3000/q/abc.def", "http://demo.localhost:3000/q/abc.def", "http://alpha.localhost:3000/q/abc", "http://alpha.localhost:3000/q/abc.def/more", "http://alpha.localhost:3000/portal/q/abc.def/answer"]) {
      expect(proxy(new NextRequest(url)).headers.get("x-middleware-rewrite"), url).toBeNull();
    }
  });
});
