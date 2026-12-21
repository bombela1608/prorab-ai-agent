import { describe, expect, it } from "vitest";
import { cashBars } from "./dashboard-cash";
import { viewVariables } from "./invoices/invoice-model";

// PILOT-F7.D17: the bars of Cash this week, each opening the open invoices due that day.

const usd = (amount: string) => ({ amount, currency: "USD" });
const DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"].map((date, index) => ({ date, amount: usd(String(index * 1000)) }));

describe("the bars of cash this week", () => {
  it("give one bar per day with its sum as text, today marked, each opening the invoices due that day", () => {
    const bars = cashBars(DAYS, "2026-12-16", "alpha");
    expect(bars.map((bar) => bar.label)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(bars[2]).toMatchObject({ current: true, value: 2000, text: "$20.00", href: "/t/alpha/invoices?due=2026-12-16" });
    expect(bars.filter((bar) => bar.current)).toHaveLength(1);
  });

  it("open the list of the open invoices due on the day", () => {
    expect(viewVariables("open", "2026-12-16")).toEqual({ status: ["OPEN", "PARTIALLY_PAID"], due: { from: "2026-12-16", to: "2026-12-16" } });
    expect(viewVariables("paid", null)).toEqual({ status: ["PAID"] });
  });
});
