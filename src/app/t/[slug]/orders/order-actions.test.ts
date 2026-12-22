import { describe, expect, it } from "vitest";
import { SALES_ORDER } from "@/platform/transitions/definitions";
import { flowSteps, invoicedTotal, lateVisit, orderActions, suggestedMinutes, type Order, type Visit } from "./order-actions";

// MVP-F6, done when 1: no status shows a button that the workflow forbids. One test per status.

const NOW = Date.parse("2026-12-17T12:00:00Z");
const ALL = () => true;
const OFFICE = (permission: string) => permission !== "order.cancel";

const visit = (status: string, fields: Partial<Visit> = {}): Visit =>
  ({ id: `v-${status}-${Math.random()}`, version: 1, status, kind: "ON_SITE", startsAt: "2026-12-17T10:00:00Z", endsAt: "2026-12-17T11:00:00Z", holdExpiresAt: status === "HELD" ? "2026-12-17T12:08:00Z" : null, assignees: [], followUpOf: null, ...fields }) as Visit;

/** The events the workflow allows from a status, as the server gives them to a person with every permission. */
const eventsOf = (status: string) => [...new Set(SALES_ORDER.rows.filter((row) => row.from === status.toLowerCase()).map((row) => row.event))].filter((event) => ["confirmed", "declined", "customer_cancelled", "business_cancelled", "hold_placed", "hold_released", "rework_opened"].includes(event));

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
    expect(orderActions(order("CONFIRMED", [visit("SCHEDULED")]), ALL, NOW)).toEqual({ main: null, menu: [{ kind: "hold", disabledReason: null }, { kind: "cancel", disabledReason: null }] });
    expect(orderActions(order("CONFIRMED", [visit("CANCELLED")]), ALL, NOW).main).toEqual({ kind: "planVisit" });
  });

  it("IN_PROGRESS: cancelling waits for the running visit; after return needed, plan the return visit", () => {
    expect(orderActions(order("IN_PROGRESS", [visit("IN_PROGRESS")]), ALL, NOW)).toEqual({
      main: null,
      menu: [
        { kind: "hold", disabledReason: "visit_running" },
        { kind: "cancel", disabledReason: "visit_running" },
      ],
    });
    const incomplete = visit("INCOMPLETE");
    expect(orderActions(order("IN_PROGRESS", [incomplete]), ALL, NOW).main).toEqual({ kind: "planReturn", followUpOfId: incomplete.id });
  });

  it.each(["CANCELLED", "CLOSED"])("%s: no step at all", (status) => {
    expect(orderActions(order(status, [visit("COMPLETED")]), ALL, NOW)).toEqual({ main: null, menu: [] });
  });

  it("ON_HOLD, which comes with the pilot, offers nothing it does not allow", () => {
    expect(orderActions({ status: "ON_HOLD", allowedEvents: [], appointments: [] } as unknown as Order, OFFICE, NOW)).toEqual({ main: null, menu: [] });
  });

  // PILOT-B6.6 (#450): an order on hold takes no new visit until it is released, and a completed order needs "Open
  // again" before its next visit, though both now have events.
  it("ON_HOLD and COMPLETED with the events of the pilot: no visit to plan, but release and open again (PILOT-F8.6)", () => {
    expect(orderActions(order("ON_HOLD", [visit("CANCELLED")]), ALL, NOW)).toEqual({ main: { kind: "release" }, menu: [{ kind: "cancel", disabledReason: null }] });
    expect(orderActions(order("COMPLETED", [visit("COMPLETED")]), ALL, NOW)).toEqual({ main: { kind: "rework" }, menu: [] });
    // Without order.manage, neither.
    const viewer = (permission: string) => permission !== "order.manage";
    expect(orderActions(order("ON_HOLD", [visit("CANCELLED")]), viewer, NOW).main).toBeNull();
    expect(orderActions(order("CONFIRMED", [visit("SCHEDULED")]), viewer, NOW).menu).toEqual([{ kind: "cancel", disabledReason: null }]);
  });

  it("an order on hold keeps the step it reached in the step bar", () => {
    expect(flowSteps("ON_HOLD", ["requested", "confirmed"]).map((step) => step.state)).toEqual(["done", "current", "next", "next", "next"]);
  });
});

describe("a late cancellation (PILOT-F8.6)", () => {
  const at = (startsAt: string, status = "SCHEDULED") => visit(status, { startsAt });
  it("is late less than freeHours before the next coming visit", () => {
    const next = at("2026-12-18T10:00:00Z");
    // 22 hours before the visit: late under 24 hours, in time under 12.
    expect(lateVisit(order("CONFIRMED", [at("2026-12-20T10:00:00Z"), next]), 24, NOW)).toBe(next);
    expect(lateVisit(order("CONFIRMED", [next]), 12, NOW)).toBeNull();
    expect(lateVisit(order("CONFIRMED", [next]), 22, NOW)).toBe(next);
  });
  it("counts only visits that still take place", () => {
    expect(lateVisit(order("CONFIRMED", [at("2026-12-18T10:00:00Z", "CANCELLED")]), 24, NOW)).toBeNull();
    expect(lateVisit(order("CONFIRMED", []), 24, NOW)).toBeNull();
    const held = at("2026-12-17T13:00:00Z", "HELD");
    expect(lateVisit(order("REQUESTED", [held]), 0, NOW)).toBeNull();
    expect(lateVisit(order("REQUESTED", [held]), 1, NOW)).toBe(held);
  });
});

describe("invoiced total", () => {
  it("sums the invoices that are not void, and is null without any", () => {
    expect(invoicedTotal([])).toBeNull();
    expect(invoicedTotal([{ status: "DRAFT", total: { amount: "52500" } }, { status: "VOID", total: { amount: "27500" } }])).toBe(BigInt(52500));
    expect(invoicedTotal([{ status: "VOID", total: { amount: "27500" } }])).toBeNull();
  });
});

// #154 item 6: Cancel opened an empty dialog for a person whose only cancel event needs order.cancel.
describe("cancel in the menu", () => {
  it("is offered only when the person has a way to cancel", () => {
    const confirmed = { ...order("CONFIRMED", [visit("SCHEDULED")]), allowedEvents: ["business_cancelled"] } as Order;
    expect(orderActions(confirmed, ALL, NOW).menu).toEqual([{ kind: "cancel", disabledReason: null }]);
    expect(orderActions(confirmed, OFFICE, NOW).menu).toEqual([]);
  });
});

// #154 item 7: a cancelled order marked its first step as failed, not the one where it stopped.
describe("the step bar", () => {
  it("marks where a cancelled order stopped, from the statuses it reached", () => {
    expect(flowSteps("CANCELLED", ["requested", "confirmed", "cancelled"]).map((step) => step.state)).toEqual(["done", "failed", "next", "next", "next"]);
    expect(flowSteps("CANCELLED", []).map((step) => step.state)).toEqual(["failed", "next", "next", "next", "next"]);
    expect(flowSteps("IN_PROGRESS", []).map((step) => step.state)).toEqual(["done", "done", "current", "next", "next"]);
  });
});

// #154 item 8: the new-order page and the plan-visit drawer counted the length of services differently.
describe("suggested minutes", () => {
  it("counts each line once, whatever its quantity, as the server does (MVP-B7)", () => {
    expect(suggestedMinutes([60, 30, 60, null])).toBe(150);
  });
});
