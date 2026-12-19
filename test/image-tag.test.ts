import { describe, expect, it } from "vitest";
import { imageTagOf } from "../scripts/image-tag";

describe("imageTagOf", () => {
  it("takes the full SHA that GitHub shows, as well as the tag itself", () => {
    expect(imageTagOf("2919187e01a2c3f4b5a6978877665544332211aa")).toBe("2919187e01a2");
    expect(imageTagOf(" 2919187E01A2 ")).toBe("2919187e01a2");
  });

  it("refuses what is shorter than a tag or not a commit, rather than guessing", () => {
    expect(imageTagOf("2919187")).toBeNull();
    expect(imageTagOf("main")).toBeNull();
    expect(imageTagOf(undefined)).toBeNull();
  });
});
