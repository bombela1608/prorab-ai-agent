import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { weeksUpTo } from "@/modules/reports/rules";
import { DashboardBlock } from "@/ui/dashboard-block";
import { RevenueByWeek } from "./dashboard-revenue";

// The block "Revenue by week" of the start page (PILOT-F7.D3) in its states, checked with axe by `npm run test:stories`.

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const REVENUE = [310_000, 420_000, 0, 510_000, 470_000, 620_000, 590_000, 482_000];
const days = weeksUpTo("2026-12-20");
const weeks = (amounts: number[]) => days.map((week, index) => ({ start: week.from, revenue: usd(amounts[index]), newLeads: 0 }));

const meta: Meta = { title: "Start/Revenue by week", decorators: [(Story) => <div className="max-w-xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <RevenueByWeek weeks={weeks(REVENUE)} base="/t/alpha" allowed invoices />,
  play: async ({ canvas }) => {
    // This week is shown first, with its word.
    const value = within(canvas.getByRole("status"));
    await expect(value.getByText("$4,820.00")).toBeVisible();
    await expect(value.getByText("(This week)")).toBeVisible();
    // Focus shows the value of another bar: the first one, after the link of the block.
    await userEvent.tab();
    await userEvent.tab();
    await expect(value.getByText("$3,100.00")).toBeVisible();
    await userEvent.click(canvas.getByText("Show as table"));
    await expect(canvas.getByRole("table", { name: "Revenue by week" }).querySelectorAll("tbody tr")).toHaveLength(8);
  },
};

export const Empty: Story = {
  render: () => <RevenueByWeek weeks={weeks(REVENUE.map(() => 0))} base="/t/alpha" allowed invoices />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No payments yet. Record or collect the first payment.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open invoices" })).toHaveAttribute("href", "/t/alpha/invoices");
  },
};

/** A person who sees payments but not invoices (a cashier) gets no link to a page that would answer forbidden. */
export const EmptyWithoutInvoices: Story = {
  render: () => <RevenueByWeek weeks={weeks(REVENUE.map(() => 0))} base="/t/alpha" allowed invoices={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No payments yet. Record or collect the first payment.")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "Open invoices" })).toBeNull();
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Revenue by week" state="loading" size="tall" /> };

/** The block comes with the numbers; when they fail, it says so with Try again. */
export const Failed: Story = { render: () => <RevenueByWeek weeks={null} base="/t/alpha" allowed invoices /> };
