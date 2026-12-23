import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { OrdersByStatus } from "./dashboard-orders";
import { overflowsSideways, smallTargets } from "./phone-checks";

// The block "Orders" of the start page (PILOT-F7.D24) in its states, checked with axe by `npm run test:stories`.

const STATUSES = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"] as const;
const WEEK = { from: "2026-12-14T06:00:00.000Z", to: "2026-12-21T06:00:00.000Z" };
const bars = (counts: number[], waiting = 0) =>
  STATUSES.map((status, index) => ({
    status,
    count: counts[index],
    waiting: status === "ON_HOLD" ? waiting : 0,
    completedFrom: status === "COMPLETED" ? WEEK.from : null,
    completedTo: status === "COMPLETED" ? WEEK.to : null,
  }));

const meta: Meta = { title: "Start/Orders by status", decorators: [(Story) => <div className="max-w-sm">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <OrdersByStatus bars={bars([2, 3, 1, 2, 2], 1)} slug="alpha" />,
  play: async ({ canvas }) => {
    // One row per status in the order of the work, each with its count and share in words, opening its list.
    await expect(canvas.getByRole("link", { name: /^Confirmed 3 orders\s*· 30%$/ })).toHaveAttribute("href", "/t/alpha/orders?view=all&status=CONFIRMED");
    // On hold longer than 3 days says Waiting, in words.
    await expect(canvas.getByRole("link", { name: /^On hold 2 orders · Waiting 1\s*· 20%$/ })).toBeVisible();
    // Completed counts this week and opens the list of this week.
    const completed = canvas.getByRole("link", { name: /^Completed this week 2 orders/ });
    await expect(completed).toHaveAttribute("href", `/t/alpha/orders?view=all&status=COMPLETED&completedFrom=${encodeURIComponent(WEEK.from)}&completedTo=${encodeURIComponent(WEEK.to)}`);
    await userEvent.click(canvas.getByText("Show as table"));
    const table = within(canvas.getByRole("table", { name: "Orders" }));
    await expect(table.getAllByRole("row")).toHaveLength(6);
    await expect(table.getByRole("row", { name: "In progress 1 10%" })).toBeVisible();
  },
};

/** On a phone (PILOT-F7.D27): every link a touch target, and nothing wider than the screen. */
export const Phone: Story = {
  ...Data,
  globals: { viewport: { value: "phone" } },
  decorators: [(Story) => <div className="w-[358px]">{Story()}</div>],
  play: async (context) => {
    await Data.play!(context);
    await expect(smallTargets(context.canvasElement)).toEqual([]);
    await expect(overflowsSideways(context.canvasElement.querySelector("section")!)).toBe(false);
  },
};

export const Empty: Story = {
  render: () => <OrdersByStatus bars={bars([0, 0, 0, 0, 0])} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No orders yet")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "New order" })).toHaveAttribute("href", "/t/alpha/orders/new");
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Orders" state="loading" /> };

/** The block comes with the numbers; when they fail, it says so with Try again. */
export const Failed: Story = {
  render: () => <OrdersByStatus bars={null} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Orders could not be loaded.")).toBeVisible();
  },
};
