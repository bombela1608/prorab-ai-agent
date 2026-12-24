import { describe, expect, it } from "vitest";
import { numberHrefs } from "./dashboard-links";
import { daysFilterOf, locationFilterOf, withQuery } from "./list-filters";
import { ACTIVE_STATUSES, statusFilterOf } from "./orders/order-paths";
import { paymentsPeriodOf } from "./payments/payment-model";
import { viewVariables } from "./invoices/invoice-model";

const DAYS = { from: "2026-06-01", to: "2026-06-30" };

describe("numberHrefs (#433)", () => {
  it("opens each list with the period and the location of the dashboard", () => {
    const hrefs = numberHrefs("acme", DAYS, "loc-1");
    expect(hrefs.revenue).toBe("/t/acme/payments?from=2026-06-01&to=2026-06-30&location=loc-1");
    expect(hrefs.activeOrders).toBe("/t/acme/orders?view=all&status=ACTIVE&location=loc-1");
    expect(hrefs.unpaid).toBe("/t/acme/invoices?view=open&location=loc-1");
    expect(hrefs.newLeads).toContain("2026-06-01");
  });

  it("leaves the location out when all locations are chosen", () => {
    const hrefs = numberHrefs("acme", DAYS, null);
    expect(hrefs.revenue).toBe("/t/acme/payments?from=2026-06-01&to=2026-06-30");
    expect(hrefs.activeOrders).not.toContain("location");
    expect(hrefs.unpaid).not.toContain("location");
  });
});

describe("list filters", () => {
  it("takes only a location the person may choose", () => {
    expect(locationFilterOf({ location: "loc-1" }, [{ id: "loc-1" }])).toBe("loc-1");
    expect(locationFilterOf({ location: "loc-9" }, [{ id: "loc-1" }])).toBeNull();
    expect(locationFilterOf({}, [{ id: "loc-1" }])).toBeNull();
  });

  it("takes only days that are dates in order", () => {
    expect(daysFilterOf({ from: "2026-06-01", to: "2026-06-30" })).toEqual(DAYS);
    expect(daysFilterOf({ from: "2026-06-30", to: "2026-06-01" })).toBeNull();
    expect(daysFilterOf({ from: "June", to: "2026-06-30" })).toBeNull();
    expect(daysFilterOf({ from: "2026-06-01" })).toBeNull();
  });

  it("leaves empty values out of a path", () => {
    expect(withQuery("/x", { a: "1", b: null, c: "" })).toBe("/x?a=1");
    expect(withQuery("/x", {})).toBe("/x");
  });

  it("reads Active as the group of active order statuses", () => {
    expect(statusFilterOf({ status: "ACTIVE" }).status).toEqual(ACTIVE_STATUSES);
    expect(statusFilterOf({ status: "COMPLETED" }).status).toEqual(["COMPLETED"]);
    expect(statusFilterOf({ status: "NOPE" }).status).toBeNull();
  });

  it("turns the days into the instants of the company's zone, the last day included", () => {
    expect(paymentsPeriodOf(DAYS, "America/Los_Angeles")).toEqual({ from: "2026-06-01T07:00:00.000Z", to: "2026-07-01T07:00:00.000Z" });
  });

  it("passes the location to the invoices list", () => {
    expect(viewVariables("open", null, "loc-1").locationId).toBe("loc-1");
    expect(viewVariables("open", null)).not.toHaveProperty("locationId");
  });
});
