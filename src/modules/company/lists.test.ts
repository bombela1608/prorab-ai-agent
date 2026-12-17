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
});
