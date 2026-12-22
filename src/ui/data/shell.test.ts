import { describe, expect, it } from "vitest";
import { readOnlyReason } from "./shell";

describe("readOnlyReason", () => {
  it("allows changes in an active company and outside the staff app", () => {
    expect(readOnlyReason({ tenantStatus: "ACTIVE" })).toBeNull();
    expect(readOnlyReason(null)).toBeNull();
  });

  it("names the read-only company", () => {
    expect(readOnlyReason({ tenantStatus: "READ_ONLY" })).toBe("This company is read-only, so nothing can be changed.");
  });

  it("names the demo, also when the demo company is active", () => {
    expect(readOnlyReason({ tenantStatus: "ACTIVE", isDemo: true })).toBe("Changes are switched off in the demo.");
  });
});
