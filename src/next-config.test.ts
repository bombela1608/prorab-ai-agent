// @ts-expect-error The copy of path-to-regexp in Next.js, which matches the sources of headers, ships no types.
import { pathToRegexp as untypedPathToRegexp } from "next/dist/compiled/path-to-regexp";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

const pathToRegexp = untypedPathToRegexp as (source: string) => RegExp;

// #59: next.config.ts gives the fixed Content-Security-Policy to every page but the chat page and the pages of a company,
// which get theirs from src/frame and src/proxy.ts. One page must never get two.

async function pathsWithPolicy() {
  const rules = await nextConfig.headers!();
  return rules.filter((rule) => rule.headers.some((header) => header.key === "Content-Security-Policy")).map((rule) => pathToRegexp(rule.source));
}

describe("next.config.ts headers", () => {
  it("send the fixed policy everywhere but on the chat page and the pages of a company", async () => {
    const rules = await pathsWithPolicy();
    const covered = (path: string) => rules.some((rule) => rule.test(path));
    for (const path of ["/", "/account/sign-in", "/privacy", "/terms", "/widget.js"]) expect(covered(path), path).toBe(true);
    for (const path of ["/frame", "/t/alpha", "/t/alpha/orders/new"]) expect(covered(path), path).toBe(false);
  });
});

describe("next.config.ts redirects", () => {
  // The old marketing page of the prototype answered at the root of the app, with links to pages that do not exist.
  it("send the root of the app to sign-in, which leads a signed-in person on", async () => {
    const rules = await nextConfig.redirects!();
    expect(rules.find((rule) => rule.source === "/")).toMatchObject({ destination: "/account/sign-in", permanent: false });
  });
});
