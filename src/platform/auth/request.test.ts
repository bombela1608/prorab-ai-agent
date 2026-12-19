import { describe, expect, it } from "vitest";
import { clientIp, cookieValue } from "./request";

const withForwardedFor = (value?: string) => new Request("http://localhost:3000/auth/sign-in", { method: "POST", headers: value === undefined ? {} : { "x-forwarded-for": value } });

describe("clientIp", () => {
  it("takes the entry that the outermost trusted proxy added", () => {
    // The browser sent the first entry itself; the one load balancer added the last.
    expect(clientIp(withForwardedFor("198.51.100.7, 203.0.113.9"), 1)).toBe("203.0.113.9");
    // Behind two proxies, the outer one added the second entry from the end; the inner one added the outer's address.
    expect(clientIp(withForwardedFor("198.51.100.7, 203.0.113.9, 10.0.0.5"), 2)).toBe("203.0.113.9");
  });

  it("takes the first entry if the request passed fewer proxies than trusted", () => {
    expect(clientIp(withForwardedFor("203.0.113.9"), 2)).toBe("203.0.113.9");
  });

  it("finds no address without the header or without a trusted proxy", () => {
    expect(clientIp(withForwardedFor(), 1)).toBeNull();
    expect(clientIp(withForwardedFor(" , "), 1)).toBeNull();
    // Without a proxy every entry comes from the browser.
    expect(clientIp(withForwardedFor("203.0.113.9"), 0)).toBeNull();
  });
});

describe("cookieValue", () => {
  const withCookie = (value: string) => new Request("http://localhost:3000/account/graphql", { headers: { cookie: value } });

  it("reads a cookie whose value holds =, as base64 does", () => {
    expect(cookieValue(withCookie("theme=dark; session=abc%2F=="), "session")).toBe("abc/==");
  });

  it("treats a cookie that cannot be decoded as missing, so the request is not signed in rather than failed", () => {
    expect(cookieValue(withCookie("session=%E0%A4"), "session")).toBeNull();
    expect(cookieValue(withCookie("theme=dark"), "session")).toBeNull();
  });
});
