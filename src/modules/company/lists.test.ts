import { describe, expect, it } from "vitest";
import { slugProblem, suggestSlug } from "./lists";

describe("address of a company", () => {
  it("is suggested from the name", () => {
    expect(suggestSlug("Bright Home Services")).toBe("bright-home-services");
    expect(suggestSlug("  Café  Nord & Co. ")).toBe("cafe-nord-co");
    expect(suggestSlug("24/7 Plumbing")).toBe("plumbing");
    expect(suggestSlug("A".repeat(60)).length).toBe(40);
  });

  it("needs 3 to 40 lowercase letters, digits and hyphens, starting with a letter", () => {
    expect(slugProblem("bright-home")).toBeNull();
    expect(slugProblem("")).toBe("required");
    expect(slugProblem("ab")).toBe("invalid");
    expect(slugProblem("1abc")).toBe("invalid");
    expect(slugProblem("Bright")).toBe("invalid");
    expect(slugProblem("a".repeat(41))).toBe("invalid");
  });

  it("keeps the names of our own hosts", () => {
    expect(slugProblem("www")).toBe("reserved");
    expect(slugProblem("api")).toBe("reserved");
  });

  it("keeps names that mail, browsers and sign-in look up by hostname", () => {
    for (const slug of ["autodiscover", "autoconfig", "mta-sts", "wpad", "login", "sso", "cdn", "assets", "billing", "security", "docs"]) {
      expect(slugProblem(slug), slug).toBe("reserved");
    }
  });

  // Refs #240: an address that reads as an empty value would hide a link built without the company.
  it("keeps words that stand for no value", () => {
    for (const slug of ["none", "null", "undefined"]) expect(slugProblem(slug), slug).toBe("reserved");
  });

  it("keeps demo and every address that starts with demo- for the demo company and its copies", () => {
    for (const slug of ["demo", "demo-x", "demo-20261221", "demo-old-20261220"]) expect(slugProblem(slug), slug).toBe("reserved");
    for (const slug of ["demolition-pros", "demos", "my-demo"]) expect(slugProblem(slug), slug).toBeNull();
  });

  // Review of #683: the cleanup of npm run ai:check deletes every company whose address starts with ai-check-.
  it("keeps every address that starts with ai-check- for the companies of the AI check", () => {
    for (const slug of ["ai-check-x", "ai-check-0123456789ab"]) expect(slugProblem(slug), slug).toBe("reserved");
    for (const slug of ["ai-checker", "my-ai-check-co"]) expect(slugProblem(slug), slug).toBeNull();
  });
});
