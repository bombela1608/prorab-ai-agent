import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// #59: the pages of a company name the file store of the settings that the server runs with, not of the build.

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

  it("gives the other pages a policy without the file store", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    for (const path of ["/account/sign-in", "/terms", "/"]) {
      const policy = policyOf(proxy(new NextRequest(`http://localhost${path}`)));
      expect(policy, path).toContain("connect-src 'self';");
      expect(policy, path).not.toContain(ORIGIN);
    }
  });

  // C-13: Next.js puts the nonce of the policy of the request on the scripts of the page, so the browser runs them.
  it("gives each request a new nonce, the same in the request that renders the page and in the answer", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    const nonces = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const response = proxy(new NextRequest("http://localhost/t/alpha/inbox"));
      const policy = policyOf(response)!;
      expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
      const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce).toBeTruthy();
      expect(policy).not.toContain("'unsafe-inline' 'strict-dynamic'");
      expect(/script-src [^;]*'unsafe-inline'/.test(policy)).toBe(false);
      nonces.add(nonce!);
    }
    expect(nonces.size).toBe(3);
  });

  it("leaves the chat page, which sends its own policy, and the files of the build", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    expect(policyOf(proxy(new NextRequest("http://widget.localhost:3000/frame", { headers: { host: "widget.localhost:3000" } })))).toBeNull();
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
});
