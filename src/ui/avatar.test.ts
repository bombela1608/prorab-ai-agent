import { describe, expect, it } from "vitest";
import { initialsOf, toneOf } from "./avatar";

describe("Avatar", () => {
  it("takes the first letters of the first two words", () => {
    expect(initialsOf("Dina Roy")).toBe("DR");
    expect(initialsOf("  maria  de la cruz ")).toBe("MD");
    expect(initialsOf("Lee")).toBe("L");
  });

  it("gives the same name the same tone", () => {
    expect(toneOf("Dina Roy")).toBe(toneOf("Dina Roy"));
  });
});
