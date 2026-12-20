import { describe, expect, it } from "vitest";
import { BOARD_LEAD_STATUSES } from "@/modules/reports/rules";
import { trendOf } from "./dashboard-numbers";
import { pipelineRows } from "./dashboard-pipeline";
import { BOARD_STATUSES } from "./leads/lead-shared";

// PILOT-F7.D2: the trend of a card always says its direction in words.

describe("the trend of a number", () => {
  it("says up, down or no change with the percent, and nothing without a base", () => {
    expect(trendOf("0.1250")).toEqual({ direction: "up", text: "Up 12.5% against the days before" });
    expect(trendOf("-0.5000")).toEqual({ direction: "down", text: "Down 50% against the days before" });
    expect(trendOf("0.0000")).toEqual({ direction: "same", text: "No change against the days before" });
    expect(trendOf(null)).toBeUndefined();
  });
});

describe("the bars of revenue by week", () => {
  it("name each week, mark the last one as this week, and give nothing without payments to read", async () => {
    const { revenueBars } = await import("./dashboard-revenue");
    const bars = revenueBars([
      { start: "2026-12-07", revenue: { amount: "0", currency: "USD" }, newLeads: 0 },
      { start: "2026-12-14", revenue: { amount: "16976", currency: "USD" }, newLeads: 7 },
    ])!;
    expect(bars.map(({ label, name, value, text, current }) => ({ label, name, value, text, current }))).toEqual([
      { label: "Dec 7", name: "Week of December 7, 2026", value: 0, text: "$0.00", current: false },
      { label: "Dec 14", name: "Week of December 14, 2026", value: 16976, text: "$169.76", current: true },
    ]);
    expect(revenueBars([{ start: "2026-12-14", revenue: null, newLeads: 7 }])).toBeNull();
  });
});

describe("the bars of the visits of this week", () => {
  it("name each day, mark today, count in words, and open the calendar on the day", async () => {
    const { weekBars } = await import("./dashboard-week");
    const bars = weekBars(
      [
        { date: "2026-12-14", count: 1 },
        { date: "2026-12-15", count: 4 },
      ],
      "2026-12-15",
      "/t/alpha",
    );
    expect(bars.map(({ label, name, text, current, href }) => ({ label, name, text, current, href }))).toEqual([
      { label: "Mon", name: "Monday, December 14", text: "1 visit", current: false, href: "/t/alpha/calendar?day=2026-12-14" },
      { label: "Tue", name: "Tuesday, December 15", text: "4 visits", current: true, href: "/t/alpha/calendar?day=2026-12-15" },
    ]);
  });
});

// PILOT-F7.D6: leads by stage. Each row opens the leads page as a list of its stage, which shows the board's statuses.
describe("the rows of leads by stage", () => {
  it("keep the order of the stages, say the count and the share in words, and open the list of the stage", () => {
    const stage = (id: string, name: string) => ({ id, name });
    const rows = pipelineRows([{ stage: stage("s1", "New"), count: 3 }, { stage: stage("s2", "Contacted"), count: 1 }, { stage: stage("s3", "Won"), count: 0 }], "alpha");
    expect(rows.map((row) => [row.name, row.text, row.share])).toEqual([["New", "3 leads", "75%"], ["Contacted", "1 lead", "25%"], ["Won", "0 leads", "0%"]]);
    expect(rows[1].href).toBe("/t/alpha/leads?view=list&stage=s2");
  });

  it("count the statuses that the leads page shows", () => {
    expect(BOARD_LEAD_STATUSES).toEqual(BOARD_STATUSES);
  });
});
