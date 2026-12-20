import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, newNonce, securityHeaders } from "./security-headers";

const NONCE = "bm9uY2Utb2YtdGhpcy1wYWdl";
const STORE = "https://prorab-files.s3.eu-central-1.amazonaws.com";

function directive(policy: string, name: string): string[] {
  const found = policy.split("; ").find((part) => part.startsWith(`${name} `));
  return found ? found.split(" ").slice(1) : [];
}

describe("contentSecurityPolicy", () => {
  it("lets pages upload to the file store and show its pictures", () => {
    const policy = contentSecurityPolicy({ nonce: NONCE, fileStoreOrigin: STORE, development: false });
    expect(directive(policy, "connect-src")).toEqual(["'self'", STORE]);
    expect(directive(policy, "img-src")).toContain(STORE);
  });

  it("refuses frames, plugins, other bases and other form targets", () => {
    const policy = contentSecurityPolicy({ nonce: NONCE, development: false });
    expect(directive(policy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(policy, "object-src")).toEqual(["'none'"]);
    expect(directive(policy, "base-uri")).toEqual(["'self'"]);
    expect(directive(policy, "form-action")).toEqual(["'self'"]);
    expect(directive(policy, "default-src")).toEqual(["'self'"]);
  });

  it("allows eval only in development", () => {
    expect(directive(contentSecurityPolicy({ nonce: NONCE, development: false }), "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(contentSecurityPolicy({ nonce: NONCE, development: true }), "script-src")).toContain("'unsafe-eval'");
  });
});

// C-13 of the security review: an injected inline script or handler must not run.
describe("scripts", () => {
  it("run only with the nonce of the request and from scripts that have it, never inline without it", () => {
    const scripts = directive(contentSecurityPolicy({ nonce: NONCE, development: false }), "script-src");
    expect(scripts).toEqual(["'self'", `'nonce-${NONCE}'`, "'strict-dynamic'"]);
    expect(scripts).not.toContain("'unsafe-inline'");
  });

  it("leave the service worker of our own address allowed", () => {
    expect(directive(contentSecurityPolicy({ nonce: NONCE, development: false }), "worker-src")).toEqual(["'self'"]);
  });

  it("get a new nonce of 128 random bits for each request", () => {
    const nonces = new Set(Array.from({ length: 100 }, newNonce));
    expect(nonces.size).toBe(100);
    for (const nonce of nonces) expect(Buffer.from(nonce, "base64")).toHaveLength(16);
  });
});

describe("securityHeaders", () => {
  it("sends HSTS, nosniff and a referrer policy", () => {
    const headers = Object.fromEntries(securityHeaders().map((header) => [header.key, header.value]));
    expect(headers["Strict-Transport-Security"]).toMatch(/^max-age=\d+; includeSubDomains$/);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });
});
