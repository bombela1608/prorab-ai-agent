import { describe, expect, it } from "vitest";
import { receivedHref, receivedOf } from "./payment-filter";

describe("the payments that Revenue opens", () => {
  it("puts the days and the location in the address, and reads them back in the company's zone", () => {
    const href = receivedHref("alpha", { from: "2026-12-01", to: "2026-12-31" }, "loc-1");
    expect(href).toBe("/t/alpha/payments?from=2026-12-01&to=2026-12-31&location=loc-1");
    const query = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(receivedOf(query, "America/Los_Angeles")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      period: { from: "2026-12-01T08:00:00.000Z", to: "2027-01-01T08:00:00.000Z" },
      locationId: "loc-1",
    });
    expect(receivedHref("alpha", { from: "2026-12-01", to: "2026-12-01" }, null)).toBe("/t/alpha/payments?from=2026-12-01&to=2026-12-01");
  });

  it("names nothing without both days, with wrong days, or with the end before the start", () => {
    expect(receivedOf({}, "UTC")).toBeNull();
    expect(receivedOf({ from: "2026-12-01" }, "UTC")).toBeNull();
    expect(receivedOf({ from: "2026-13-01", to: "2026-12-31" }, "UTC")).toBeNull();
    expect(receivedOf({ from: "2026-12-31", to: "2026-12-01" }, "UTC")).toBeNull();
    expect(receivedOf({ from: "2026-12-01", to: "2026-12-01", location: "" }, "UTC")?.locationId).toBeNull();
  });
});
