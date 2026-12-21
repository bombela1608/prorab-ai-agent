import { describe, expect, it } from "vitest";
import { conversionRows, NO_SHARE } from "./dashboard-conversion";
import { funnelFilter, funnelOf } from "./leads/lead-shared";

// PILOT-F7.D16: the funnel of the last 30 days, each bar opening its leads list.

const DAYS = { from: "2026-11-21", to: "2026-12-20" };

describe("the bars of the conversion", () => {
  it("give created, quoted and won with their share of the created ones, each opening its list", () => {
    const rows = conversionRows({ ...DAYS, leads: 8, quoted: 4, won: 1 }, "alpha");
    expect(rows.map((row) => [row.name, row.text, row.share])).toEqual([
      ["Leads created", "8 leads", "100%"],
      ["Quote sent", "4 leads", "50%"],
      ["Won", "1 lead", "13%"],
    ]);
    expect(rows[1].href).toBe("/t/alpha/leads?view=list&from=2026-11-21&to=2026-12-20&step=quoted");
  });

  it("show the shares as - when there is no lead, not a division by zero", () => {
    expect(conversionRows({ ...DAYS, leads: 0, quoted: 0, won: 0 }, "alpha").map((row) => row.share)).toEqual([NO_SHARE, NO_SHARE, NO_SHARE]);
  });

  it("leave out the quoted bar for a person who may not read quotes", () => {
    expect(conversionRows({ ...DAYS, leads: 3, quoted: null, won: 1 }, "alpha").map((row) => row.key)).toEqual(["created", "won"]);
  });

  it("open lists that count as the dashboard: every pipeline, and no status but won", () => {
    const period = { from: "2026-11-21T06:00:00.000Z", to: "2026-12-21T06:00:00.000Z" };
    expect(funnelFilter("created", period)).toEqual({ pipelineId: null, status: null, period, quoted: null });
    expect(funnelFilter("quoted", period)).toMatchObject({ quoted: true, status: null });
    expect(funnelFilter("won", period)).toMatchObject({ quoted: null, status: ["WON"] });
  });
});

describe("the address of a step of the funnel", () => {
  const query = (step: string) => ({ view: "list", from: "2026-11-21", to: "2026-12-20", step });

  it("gives the days in the company's zone", () => {
    expect(funnelOf(query("won"), "America/Chicago", true)).toEqual({
      step: "won",
      from: "2026-11-21",
      to: "2026-12-20",
      period: { from: "2026-11-21T06:00:00.000Z", to: "2026-12-21T06:00:00.000Z" },
    });
  });

  // Review of #542: the list of Quote sent would be refused without quote.read; the plain list shows instead.
  it("leaves out Quote sent for a person who may not read quotes, and wrong addresses", () => {
    expect(funnelOf(query("quoted"), "UTC", false)).toBeNull();
    expect(funnelOf(query("quoted"), "UTC", true)?.step).toBe("quoted");
    expect(funnelOf({ ...query("won"), from: "2026-12-21" }, "UTC", true)).toBeNull();
    expect(funnelOf(query("lost"), "UTC", true)).toBeNull();
  });
});
