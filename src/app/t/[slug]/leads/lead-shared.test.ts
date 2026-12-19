import { describe, expect, it } from "vitest";
import { leadName } from "./lead-shared";

describe("leadName", () => {
  it("shows a phone as people read it when the lead has no name (#240)", () => {
    expect(leadName({ contactName: null, contactPhone: "+1 415 555 0161", contactEmail: null })).toBe("(415) 555-0161");
    expect(leadName({ contactName: "Ann", contactPhone: "+1 415 555 0161", contactEmail: null })).toBe("Ann");
  });
});
