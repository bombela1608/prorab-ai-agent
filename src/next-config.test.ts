// @ts-expect-error The copy of path-to-regexp in Next.js, which matches the sources of headers, ships no types.
import { pathToRegexp as untypedPathToRegexp } from "next/dist/compiled/path-to-regexp";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

const pathToRegexp = untypedPathToRegexp as (source: string) => RegExp;

// #59 and C-13: every page gets its Content-Security-Policy from src/proxy.ts, with a nonce for each request, and the
// chat page from src/modules/conversations/frame.ts. A policy written into the build would be a second one.

describe("next.config.ts headers", () => {
  it("send no Content-Security-Policy", async () => {
    const rules = await nextConfig.headers!();
    expect(rules.filter((rule) => rule.headers.some((header) => header.key === "Content-Security-Policy"))).toEqual([]);
  });

  it("send the other security headers everywhere but on the chat page", async () => {
    const rules = (await nextConfig.headers!()).filter((rule) => rule.headers.some((header) => header.key === "Strict-Transport-Security"));
    const covered = (path: string) => rules.some((rule) => pathToRegexp(rule.source).test(path));
    for (const path of ["/", "/account/sign-in", "/t/alpha/orders/new", "/widget.js"]) expect(covered(path), path).toBe(true);
    expect(covered("/frame")).toBe(false);
  });
});

describe("next.config.ts redirects", () => {
  // The old marketing page of the prototype answered at the root of the app, with links to pages that do not exist.
  it("send the root of the app to sign-in, which leads a signed-in person on", async () => {
    const rules = await nextConfig.redirects!();
    expect(rules.find((rule) => rule.source === "/")).toMatchObject({ destination: "/account/sign-in", permanent: false });
  });
});
