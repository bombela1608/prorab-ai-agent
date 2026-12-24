import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { numberHrefs } from "./dashboard-links";
import { expect, userEvent } from "storybook/test";
import { weeksUpTo } from "@/modules/reports/rules";
import { DashboardBlock } from "@/ui/dashboard-block";
import { DashboardNumbers, type DashboardNumbersData } from "./dashboard-numbers";

const HREFS = numberHrefs("alpha", { from: "2026-12-01", to: "2026-12-22" }, null);

// The numbers of the start page (PILOT-F7.D2) in their states, checked with axe by `npm run test:stories`.

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const REVENUE = [310_000, 420_000, 380_000, 510_000, 470_000, 620_000, 590_000, 482_000];
const LEADS = [6, 9, 7, 11, 8, 12, 10, 9];
const days = weeksUpTo("2026-12-20");

const DATA: DashboardNumbersData = {
  revenue: usd(4_820_000),
  revenueChange: "0.1200",
  activeOrders: 31,
  newLeads: 9,
  newLeadsChange: "-0.2500",
  unpaid: usd(630_000),
  overdue: usd(124_000),
  attention: [],
  pipeline: [],
  orderStatuses: [],
  teamToday: [],
  newCustomers: null,
  topCustomers: null,
  topUnpaid: [],
  recentActivity: [], cashWeek: [], conversion: null,
  weeks: days.map((week, index) => ({ start: week.from, revenue: usd(REVENUE[index]), newLeads: LEADS[index] })),
};

const EMPTY: DashboardNumbersData = {
  revenue: usd(0),
  revenueChange: null,
  activeOrders: 0,
  newLeads: 0,
  newLeadsChange: null,
  unpaid: usd(0),
  overdue: usd(0),
  attention: [],
  pipeline: [],
  orderStatuses: [],
  teamToday: [],
  newCustomers: null,
  topCustomers: null,
  topUnpaid: [],
  recentActivity: [], cashWeek: [], conversion: null,
  weeks: days.map((week) => ({ start: week.from, revenue: usd(0), newLeads: 0 })),
};

const meta: Meta = { title: "Start/Numbers" };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <DashboardNumbers numbers={DATA} hrefs={HREFS} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("img", { name: "Revenue of the last 8 weeks, from $3,100.00 to $4,820.00" })).toBeVisible();
    await expect(canvas.getByText("Up 12% against the days before")).toBeVisible();
    await expect(canvas.getByText("Down 25% against the days before")).toBeVisible();
    await userEvent.click(canvas.getByText("Show the last 8 weeks as a table"));
    await expect(canvas.getByRole("table", { name: "The last 8 weeks" }).querySelectorAll("tbody tr")).toHaveLength(8);
  },
};

export const Empty: Story = {
  render: () => <DashboardNumbers numbers={EMPTY} hrefs={HREFS} />,
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText("$0.00")).toHaveLength(2);
    await expect(canvas.queryAllByRole("img")).toHaveLength(0);
    await expect(canvas.queryByText("Show the last 8 weeks as a table")).toBeNull();
  },
};

export const OnlySomeNumbers: Story = {
  render: () => <DashboardNumbers numbers={{ ...DATA, revenue: null, revenueChange: null, unpaid: null, overdue: null, weeks: DATA.weeks.map((week) => ({ ...week, revenue: null })) }} hrefs={HREFS} />,
};

/** The page waits for the numbers; a failure shows in their place, as every block of the dashboard (#505). */
export const Loading: Story = { render: () => <DashboardBlock title="This month" state="loading" /> };

export const Failed: Story = { render: () => <DashboardBlock title="This month" state="error" reference="req-7f3a" /> };
