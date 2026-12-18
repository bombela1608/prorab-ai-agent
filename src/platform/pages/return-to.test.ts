import { describe, expect, it } from "vitest";
import { safeReturnTo, signInHref } from "./return-to";

describe("safeReturnTo", () => {
  it("keeps our own pages with their query", () => {
    expect(safeReturnTo("/t/alpha/team/employees?search=dina#top")).toBe("/t/alpha/team/employees?search=dina#top");
  });

  it.each([
    ["another site", "https://evil.example/"],
    ["a protocol-relative address", "//evil.example/"],
    ["a backslash trick", "/\\evil.example"],
    ["a relative path", "t/alpha"],
    ["javascript", "javascript:alert(1)"],
    ["control characters", "/t/alpha\n"],
    ["Next internals", "/_next/static/x.js"],
    ["a dot segment before two slashes", "/.//evil.example"],
    ["a parent segment before two slashes", "/a/..//evil.example/x?y=1"],
    ["an encoded dot segment before two slashes", "/%2e//evil.example"],
    ["nothing", null],
  ])("refuses %s", (_name, value) => {
    expect(safeReturnTo(value)).toBeNull();
  });
});

describe("signInHref", () => {
  it("leads to the real sign-in or the mock with the page to come back to", () => {
    expect(signInHref("/t/alpha/team/employees")).toBe("/account/sign-in?next=%2Ft%2Falpha%2Fteam%2Femployees");
    expect(signInHref("https://evil.example")).toBe("/account/sign-in");
    expect(signInHref("/account/me")).toBe("/account/sign-in?next=%2Faccount%2Fme");
    expect(signInHref("/account/reset/abc")).toBe("/account/sign-in");
  });
});
