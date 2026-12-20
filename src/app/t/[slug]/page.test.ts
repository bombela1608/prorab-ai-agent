import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";

// Review of #469: the numbers of the dashboard are extra. If their operation fails, the start page still shows today's
// visits, and the error is reported.

const reported: unknown[] = [];
const dayVisits: Record<string, unknown>[] = [];

vi.mock("./shell-data", () => ({
  staffOf: async () => ({ slug: "alpha", session: { requestId: "request", tenantId: "tenant", can: () => true } }),
  shellOf: async () => ({ me: { role: { key: "owner", permissions: ["report.read", "schedule.read", "order.read", "lead.read", "tenant.manage"].map((permission) => ({ permission })) } } }),
}));
vi.mock("@/platform/error-reporter", () => ({ errorReporter: () => ({ report: (error: unknown) => void reported.push(error) }) }));
vi.mock("@/platform/pages", () => ({
  runOperation: async (_context: unknown, document: { definitions: { name?: { value: string } }[] }, variables: Record<string, unknown>) => {
    const name = document.definitions[0].name?.value;
    if (name === "DayVisits") dayVisits.push(variables);
    if (name === "Start") return { tenant: { timeZone: "UTC" }, onboarding: [], settings: [{ key: "onboarding.closed", value: true }] };
    if (name === "Today" || name === "DayVisits") return { appointments: { totalCount: 0, nodes: [] } };
    if (name === "GettingStarted") return { gettingStarted: { hidden: true, steps: [] } };
    if (name === "FollowUps") return { leads: { totalCount: 0, nodes: [] } };
    throw new Error("The numbers failed");
  },
}));

/** The whole page as HTML, once every block has loaded. The blocks stream in, each in its own Suspense. */
async function html(node: ReactNode): Promise<string> {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

describe("the start page", () => {
  it("shows today's visits when the numbers fail, and reports the error", async () => {
    const { default: CompanyStart } = await import("./page");
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }) }));
    expect(page).toContain("No visits today");
    expect(page).not.toContain("Revenue");
    // PILOT-F7 D1: the blocks that need the numbers show their error with Try again; the header keeps its links.
    expect(page).toContain("This month could not be loaded.");
    // PILOT-F7.D5: the visits of this week have their own operation and still show.
    expect(page).toContain("No visits this week.");
    expect(page).toContain("Needs attention could not be loaded.");
    expect(page).toContain("Try again");
    expect(page).toContain("Open calendar");
    expect(reported).toHaveLength(1);
  });

  // Review of #509: a bar counts the visits that the calendar shows on that day, so cancelled ones are left out.
  it("counts the visits of each day with the statuses of the calendar", async () => {
    const { default: CompanyStart } = await import("./page");
    const { SHOWN_STATUSES } = await import("./calendar/calendar-paths");
    dayVisits.length = 0;
    await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }) }));
    expect(dayVisits).toHaveLength(7);
    for (const variables of dayVisits) expect(variables.status).toEqual(SHOWN_STATUSES);
    expect(SHOWN_STATUSES).not.toContain("CANCELLED");
  });
});

// PILOT-F7.D13: the slots of both waves and their order on the phone and at 1280 px.
describe("the slots of the first screen", async () => {
  const { DASHBOARD_GRID, SLOT } = await import("./dashboard-layout");
  const ORDER = { "order-first": -1 } as Record<string, number>;
  const orderOf = (classes: string, prefix: "" | "lg:") => {
    const found = classes.split(" ").find((name) => name.startsWith(`${prefix}order-`) && (prefix || !name.includes(":")))!.slice(prefix.length);
    return ORDER[found] ?? Number(found.slice("order-".length));
  };
  const sorted = (prefix: "" | "lg:") => (Object.keys(SLOT) as (keyof typeof SLOT)[]).sort((a, b) => orderOf(SLOT[a], prefix) - orderOf(SLOT[b], prefix));

  it("puts the checklist first on the phone, follow-ups after My tasks, the second wave, then orders by status (#549)", () => {
    expect(sorted("")).toEqual([
      "gettingStarted", "numbers", "today", "attention", "tasks", "followUps", "waiting", "pipeline", "revenue", "week", "unpaid", "payments", "activity",
      "quotes", "cashWeek", "conversion", "aiActivity", "orders",
    ]);
    expect(new Set(Object.values(SLOT).map((classes) => orderOf(classes, ""))).size).toBe(Object.keys(SLOT).length);
  });

  it("at 1280 px keeps rows 1 to 5 and adds row 6 (4, 4, 4), row 7 (6, 6) and row 8 (6) under the checklist", () => {
    expect(sorted("lg:")).toEqual([
      "gettingStarted", "numbers", "revenue", "attention", "today", "week", "tasks", "pipeline", "waiting", "unpaid", "payments", "activity",
      "quotes", "conversion", "cashWeek", "followUps", "aiActivity", "orders",
    ]);
    const span = (slot: keyof typeof SLOT) => Number(SLOT[slot].match(/lg:col-span-(\d+)/)![1]);
    expect(span("gettingStarted")).toBe(12);
    expect([span("quotes"), span("conversion"), span("cashWeek")]).toEqual([4, 4, 4]);
    expect([span("followUps"), span("aiActivity")]).toEqual([6, 6]);
    expect(span("orders")).toBe(6);
  });

  it("fills the gap of a missing block with the next one that fits", () => {
    expect(DASHBOARD_GRID).toContain("lg:grid-flow-row-dense");
  });
});
