import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "./security-headers";

const STORE = "https://prorab-files.s3.eu-central-1.amazonaws.com";

function directive(policy: string, name: string): string[] {
  const found = policy.split("; ").find((part) => part.startsWith(`${name} `));
  return found ? found.split(" ").slice(1) : [];
}

describe("contentSecurityPolicy", () => {
  it("lets pages upload to the file store and show its pictures", () => {
    const policy = contentSecurityPolicy({ fileStoreOrigin: STORE, development: false });
    expect(directive(policy, "connect-src")).toEqual(["'self'", STORE]);
    expect(directive(policy, "img-src")).toContain(STORE);
  });

  it("refuses frames, plugins, other bases and other form targets", () => {
    const policy = contentSecurityPolicy({ development: false });
    expect(directive(policy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(policy, "object-src")).toEqual(["'none'"]);
    expect(directive(policy, "base-uri")).toEqual(["'self'"]);
    expect(directive(policy, "form-action")).toEqual(["'self'"]);
    expect(directive(policy, "default-src")).toEqual(["'self'"]);
  });

  it("allows eval only in development", () => {
    expect(directive(contentSecurityPolicy({ development: false }), "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(contentSecurityPolicy({ development: true }), "script-src")).toContain("'unsafe-eval'");
  });
});

describe("securityHeaders", () => {
  it("sends HSTS, nosniff and a referrer policy", () => {
    const headers = Object.fromEntries(securityHeaders({ development: false }).map((header) => [header.key, header.value]));
    expect(headers["Strict-Transport-Security"]).toMatch(/^max-age=\d+; includeSubDomains$/);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });
});
