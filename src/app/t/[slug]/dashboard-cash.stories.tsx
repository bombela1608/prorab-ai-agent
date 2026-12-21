import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { CashThisWeek } from "./dashboard-cash";

// The block "Cash this week" of the start page (PILOT-F7.D17) in its states, checked with axe by `npm run test:stories`.

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const DATES = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
const days = (amounts: number[]) => DATES.map((date, index) => ({ date, amount: usd(amounts[index]) }));

const meta: Meta = { title: "Start/Cash this week", decorators: [(Story) => <div className="max-w-xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <CashThisWeek days={days([0, 125_000, 48_000, 0, 230_000, 0, 0])} overdue={usd(64_000)} today="2026-12-16" slug="alpha" canCreate />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Overdue: $640.00" })).toHaveAttribute("href", "/t/alpha/invoices?view=overdue");
    await expect(canvas.getByRole("heading", { name: "Cash this week" })).toBeVisible();
  },
};

export const Empty: Story = {
  render: () => <CashThisWeek days={days([0, 0, 0, 0, 0, 0, 0])} overdue={usd(0)} today="2026-12-16" slug="alpha" canCreate />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Nothing is due this week")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Create invoice" })).toHaveAttribute("href", "/t/alpha/invoices/new");
  },
};

/** Nothing due this week, but some invoices are late: the block shows the overdue sum, not the empty state. */
export const OnlyOverdue: Story = {
  render: () => <CashThisWeek days={days([0, 0, 0, 0, 0, 0, 0])} overdue={usd(9_900)} today="2026-12-16" slug="alpha" canCreate={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("Nothing is due this week")).toBeNull();
    await expect(canvas.getByRole("link", { name: "Overdue: $99.00" })).toBeVisible();
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Cash this week" state="loading" size="tall" /> };

/** The block comes with the numbers; when they fail, it says so with Try again. */
export const Failed: Story = { render: () => <CashThisWeek days={null} overdue={null} today="2026-12-16" slug="alpha" canCreate /> };
