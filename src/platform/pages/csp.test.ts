import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, newNonce } from "./csp";

const directive = (policy: string, name: string) => policy.split("; ").find((part) => part.startsWith(`${name} `));

describe("contentSecurityPolicy", () => {
  it("runs only scripts with the nonce of the request, and no eval in a production build", () => {
    const policy = contentSecurityPolicy({ nonce: "abc", development: false, filesOrigin: null, https: true });
    expect(directive(policy, "script-src")).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  it("allows the file store for photos and uploads, and eval only on the dev server", () => {
    const policy = contentSecurityPolicy({ nonce: "abc", development: true, filesOrigin: "http://localhost:9000", https: false });
    expect(directive(policy, "img-src")).toBe("img-src 'self' blob: data: http://localhost:9000");
    expect(directive(policy, "connect-src")).toBe("connect-src 'self' http://localhost:9000");
    expect(directive(policy, "script-src")).toContain("'unsafe-eval'");
    expect(policy).not.toContain("upgrade-insecure-requests");
  });
});

describe("newNonce", () => {
  it("is new for each request", () => {
    expect(newNonce()).not.toBe(newNonce());
    expect(newNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});
