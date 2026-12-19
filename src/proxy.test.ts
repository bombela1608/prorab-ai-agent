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

  it("leaves the policy of the account pages to next.config.ts", async () => {
    const proxy = await proxyWith(S3_SETTINGS);
    expect(policyOf(proxy(new NextRequest("http://localhost/account/sign-in")))).toBeNull();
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
