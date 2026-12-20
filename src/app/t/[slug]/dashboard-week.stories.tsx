import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { VisitsThisWeek } from "./dashboard-week";

// The block "Visits this week" of the start page (PILOT-F7.D5) in its states, checked with axe by `npm run test:stories`.

const DATES = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
const days = (counts: number[]) => DATES.map((date, index) => ({ date, count: counts[index] }));

const meta: Meta = { title: "Start/Visits this week", decorators: [(Story) => <div className="max-w-xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <VisitsThisWeek days={days([5, 7, 3, 8, 6, 1, 0])} today="2026-12-17" base="/t/alpha" canPlan />,
  play: async ({ canvas }) => {
    await expect(within(canvas.getByRole("status")).getByText("8 visits")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Thursday, December 17, Today: 8 visits" })).toHaveAttribute("href", "/t/alpha/calendar?day=2026-12-17");
    // 7 bars and the link of the block to the calendar.
    await expect(canvas.getAllByRole("link", { name: /visits?$/ })).toHaveLength(7);
  },
};

export const Empty: Story = {
  render: () => <VisitsThisWeek days={days([0, 0, 0, 0, 0, 0, 0])} today="2026-12-17" base="/t/alpha" canPlan />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No visits this week.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Plan a visit" })).toHaveAttribute("href", "/t/alpha/calendar");
  },
};

/** A person who reads the calendar but may not plan gets no "Plan a visit". */
export const EmptyReadOnly: Story = {
  render: () => <VisitsThisWeek days={days([0, 0, 0, 0, 0, 0, 0])} today="2026-12-17" base="/t/alpha" canPlan={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No visits this week.")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "Plan a visit" })).toBeNull();
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Visits this week" state="loading" size="tall" /> };

export const Failed: Story = { render: () => <VisitsThisWeek days={null} today="2026-12-17" base="/t/alpha" canPlan /> };
