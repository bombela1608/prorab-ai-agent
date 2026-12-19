import { describe, expect, it } from "vitest";
import { SALES_ORDER } from "@/platform/transitions/definitions";
import { invoicedTotal, orderActions, type Order, type Visit } from "./order-actions";

// MVP-F6, done when 1: no status shows a button that the workflow forbids. One test per status.

const NOW = Date.parse("2026-12-17T12:00:00Z");
const ALL = () => true;
const OFFICE = (permission: string) => permission !== "order.cancel";

const visit = (status: string, fields: Partial<Visit> = {}): Visit =>
  ({ id: `v-${status}-${Math.random()}`, version: 1, status, kind: "ON_SITE", startsAt: "2026-12-17T10:00:00Z", endsAt: "2026-12-17T11:00:00Z", holdExpiresAt: status === "HELD" ? "2026-12-17T12:08:00Z" : null, assignees: [], followUpOf: null, ...fields }) as Visit;

/** The events the workflow allows from a status, as the server gives them to a person with every permission. */
const eventsOf = (status: string) => [...new Set(SALES_ORDER.rows.filter((row) => row.from === status.toLowerCase()).map((row) => row.event))].filter((event) => ["confirmed", "declined", "customer_cancelled", "business_cancelled"].includes(event));

const order = (status: string, appointments: Visit[] = []): Order => ({ status, allowedEvents: eventsOf(status), appointments }) as unknown as Order;

describe("the steps of an order", () => {
  it("REQUESTED with a held visit: confirm, and cancel in the menu", () => {
    expect(orderActions(order("REQUESTED", [visit("HELD")]), ALL, NOW)).toEqual({ main: { kind: "confirm" }, menu: [{ kind: "cancel", disabledReason: null }] });
  });

  it("REQUESTED without a held visit: plan a visit, which confirms it; a hold that ended counts as none", () => {
    expect(orderActions(order("REQUESTED"), ALL, NOW).main).toEqual({ kind: "planVisit" });
    expect(orderActions(order("REQUESTED", [visit("HELD", { holdExpiresAt: "2026-12-17T11:59:00Z" })]), ALL, NOW).main).toEqual({ kind: "planVisit" });
    expect(orderActions(order("REQUESTED"), (permission) => permission !== "schedule.manage", NOW).main).toBeNull();
  });

  it("CONFIRMED with a visit: no main step; without one: plan a visit", () => {
    expect(orderActions(order("CONFIRMED", [visit("SCHEDULED")]), ALL, NOW)).toEqual({ main: null, menu: [{ kind: "cancel", disabledReason: null }] });
    expect(orderActions(order("CONFIRMED", [visit("CANCELLED")]), ALL, NOW).main).toEqual({ kind: "planVisit" });
  });

  it("IN_PROGRESS: cancelling waits for the running visit; after return needed, plan the return visit", () => {
    expect(orderActions(order("IN_PROGRESS", [visit("IN_PROGRESS")]), ALL, NOW)).toEqual({ main: null, menu: [{ kind: "cancel", disabledReason: "visit_running" }] });
    const incomplete = visit("INCOMPLETE");
    expect(orderActions(order("IN_PROGRESS", [incomplete]), ALL, NOW).main).toEqual({ kind: "planReturn", followUpOfId: incomplete.id });
  });

  it.each(["COMPLETED", "CANCELLED", "CLOSED"])("%s: no step at all", (status) => {
    expect(orderActions(order(status, [visit("COMPLETED")]), ALL, NOW)).toEqual({ main: null, menu: [] });
  });

  it("ON_HOLD, which comes with the pilot, offers nothing it does not allow", () => {
    expect(orderActions({ status: "ON_HOLD", allowedEvents: [], appointments: [] } as unknown as Order, OFFICE, NOW)).toEqual({ main: null, menu: [] });
  });
});

describe("invoiced total", () => {
  it("sums the invoices that are not void, and is null without any", () => {
    expect(invoicedTotal([])).toBeNull();
    expect(invoicedTotal([{ status: "DRAFT", total: { amount: "52500" } }, { status: "VOID", total: { amount: "27500" } }])).toBe(BigInt(52500));
    expect(invoicedTotal([{ status: "VOID", total: { amount: "27500" } }])).toBeNull();
  });
});
