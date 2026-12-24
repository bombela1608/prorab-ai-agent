import { describe, expect, it } from "vitest";
import { productionRefusal, releaseTargetOf, stagingRequired } from "../scripts/release-target";

// PILOT-I4 (#461): `npm run release -- staging|production`, and production refuses a version that has not passed on
// staging. Staging is read through a fake stack reader here.

describe("release target", () => {
  it("is production without a word, and the word given before or after the flags", () => {
    expect(releaseTargetOf([])).toBe("production");
    expect(releaseTargetOf(["staging"])).toBe("staging");
    expect(releaseTargetOf(["production", "--back", "abcdef123456"])).toBe("production");
    // The commit after --back is not a target.
    expect(releaseTargetOf(["--back", "abcdef123456"])).toBe("production");
  });

  it("refuses another word or two targets", () => {
    expect(() => releaseTargetOf(["prod"])).toThrow(/staging\|production/);
    expect(() => releaseTargetOf(["staging", "production"])).toThrow(/Name one target/);
  });
});

describe("production after staging", () => {
  const never = () => {
    throw new Error("Staging must not be read while the rule is off.");
  };

  it("is off unless switched on with true, and then does not read staging", () => {
    expect(stagingRequired(undefined)).toBe(false);
    expect(stagingRequired("1")).toBe(false);
    expect(stagingRequired("true")).toBe(true);
    expect(productionRefusal("abcdef123456", false, never)).toBeNull();
  });

  it("when on, releases only the version that passed on staging", () => {
    expect(productionRefusal("abcdef123456", true, () => "abcdef123456")).toBeNull();
    expect(productionRefusal("abcdef123456", true, () => "0123456789ab")).toMatch(/abcdef123456 has not passed on staging \(staging has 0123456789ab\)/);
    expect(productionRefusal("abcdef123456", true, () => "")).toMatch(/staging has no version/);
    expect(productionRefusal("abcdef123456", true, () => undefined)).toMatch(/ProrabStaging does not exist/);
  });
});
