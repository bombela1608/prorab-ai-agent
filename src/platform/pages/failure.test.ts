import { describe, expect, it } from "vitest";
import { pageFailure } from "./failure";

describe("a failed operation of a page", () => {
  it("opens sign-in, shows not found, or reports only an internal error", () => {
    expect(pageFailure("UNAUTHENTICATED")).toBe("sign-in");
    expect(pageFailure("NOT_FOUND")).toBe("not-found");
    expect(pageFailure("FORBIDDEN")).toBe("not-found");
    expect(pageFailure("INTERNAL")).toBe("report");
  });

  // #142: an invitation link that is unknown or asked for too often is no internal error.
  it("shows its own text for a refusal such as RATE_LIMITED, without a report", () => {
    expect(pageFailure("RATE_LIMITED")).toBe("refuse");
    expect(pageFailure("VALIDATION")).toBe("refuse");
  });
});
