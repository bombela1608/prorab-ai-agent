import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";

// Review of #469: the numbers of the dashboard are extra. If their operation fails, the start page still shows today's
// visits, and the error is reported.

const reported: unknown[] = [];
const dayVisits: Record<string, unknown>[] = [];
/** The variables of each operation the page ran, by name. */
const asked = new Map<string, Record<string, unknown>>();

vi.mock("./shell-data", () => ({
  staffOf: async () => ({ slug: "alpha", session: { requestId: "request", tenantId: "tenant", can: () => true } }),
  shellOf: async () => ({ me: { id: "member", role: { key: "owner", permissions: ["report.read", "schedule.read", "order.read", "lead.read", "tenant.manage"].map((permission) => ({ permission })) } } }),
}));
const saved = new Map<string, string>();
// The choice of period and location is a client component; outside the app router it gets a router that does nothing.
// The live header (D26) listens in effects only, which a render on the server does not run.
vi.mock("urql", async (original) => ({ ...(await original<typeof import("urql")>()), useClient: () => ({}) }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ push: () => undefined }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (saved.has(name) ? { name, value: saved.get(name) } : undefined) }) }));
vi.mock("@/platform/error-reporter", () => ({ errorReporter: () => ({ report: (error: unknown) => void reported.push(error) }) }));
vi.mock("@/platform/pages", () => ({
  runOperation: async (_context: unknown, document: { definitions: { name?: { value: string } }[] }, variables: Record<string, unknown>) => {
    const name = document.definitions[0].name?.value;
    if (name === "DayVisits") dayVisits.push(variables);
    if (name) asked.set(name, variables);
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
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({}) }));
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
    await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({}) }));
    expect(dayVisits).toHaveLength(7);
    for (const variables of dayVisits) expect(variables.status).toEqual(SHOWN_STATUSES);
    expect(SHOWN_STATUSES).not.toContain("CANCELLED");
  });
});

// PILOT-F7.D25: the period and location of the first screen go to the numbers and to every block that takes them.
describe("the choice of period and location", () => {
  const today = new Date().toISOString().slice(0, 10);

  it("is this month so far without a choice", async () => {
    const { default: CompanyStart } = await import("./page");
    saved.clear();
    await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({}) }));
    expect(asked.get("Dashboard")).toEqual({ period: { from: `${today.slice(0, 8)}01`, to: today }, locationId: undefined });
  });

  it("takes the period of the address, else the one the member's cookie kept", async () => {
    const { default: CompanyStart } = await import("./page");
    const { periodDays, filtersCookie } = await import("./dashboard-filters-model");
    saved.clear();
    saved.set(filtersCookie("member"), "period=quarter");
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({}) }));
    expect(asked.get("Dashboard")!.period).toEqual(periodDays("quarter", today));
    expect(page).toContain('aria-current="true"');
    await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({ period: "last30" }) }));
    expect(asked.get("Dashboard")!.period).toEqual(periodDays("last30", today));
  });

  it("offers no location to a person who may not read the locations, and asks for none", async () => {
    const { default: CompanyStart } = await import("./page");
    saved.clear();
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({ location: "elsewhere" }) }));
    expect(page).not.toContain("<select");
    for (const name of ["Dashboard", "Today", "DayVisits"]) expect(asked.get(name)!.locationId).toBeUndefined();
  });
});

// PILOT-F7.D26: the header says when the blocks were loaded, with Refresh; each person listens to what their blocks show.
describe("the live blocks", () => {
  it("show the time of the load and Refresh in the header", async () => {
    const { default: CompanyStart } = await import("./page");
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({}) }));
    expect(page).toMatch(/Updated (<!-- -->)?\d{2}:\d{2}/);
    expect(page).toContain(">Refresh<");
    expect(page).not.toContain("Not live");
  });

  it("listen only to the changes of the blocks the person may see", async () => {
    const { liveFeeds } = await import("./dashboard-live-model");
    expect(liveFeeds(() => true)).toEqual({ conversations: true, visits: true, notices: true });
    expect(liveFeeds((permission) => permission === "schedule.read")).toEqual({ conversations: false, visits: true, notices: false });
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

  it("puts the checklist first on the phone, follow-ups after My tasks, the second wave, then orders by status (#549), team today (#547) and customers (#548)", () => {
    expect(sorted("")).toEqual([
      "gettingStarted", "filters", "numbers", "today", "attention", "approvals", "tasks", "followUps", "waiting", "pipeline", "revenue", "week", "unpaid", "payments", "activity",
      "quotes", "cashWeek", "conversion", "aiActivity", "orders", "team", "customers",
    ]);
    expect(new Set(Object.values(SLOT).map((classes) => orderOf(classes, ""))).size).toBe(Object.keys(SLOT).length);
  });

  it("at 1280 px keeps rows 1 to 5 and adds row 6 (4, 4, 4), row 7 (6, 6) and row 8 (6, 6) under the checklist", () => {
    expect(sorted("lg:")).toEqual([
      "gettingStarted", "filters", "numbers", "revenue", "attention", "approvals", "today", "week", "tasks", "pipeline", "waiting", "unpaid", "payments", "activity",
      "quotes", "conversion", "cashWeek", "followUps", "aiActivity", "orders", "team", "customers",
    ]);
    const span = (slot: keyof typeof SLOT) => Number(SLOT[slot].match(/lg:col-span-(\d+)/)![1]);
    expect(span("gettingStarted")).toBe(12);
    expect([span("quotes"), span("conversion"), span("cashWeek")]).toEqual([4, 4, 4]);
    expect([span("followUps"), span("aiActivity")]).toEqual([6, 6]);
    expect([span("orders"), span("team"), span("customers")]).toEqual([6, 6, 6]);
  });

  it("fills the gap of a missing block with the next one that fits", () => {
    expect(DASHBOARD_GRID).toContain("lg:grid-flow-row-dense");
  });
});
