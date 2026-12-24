import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { AssistantBlock, type AssistantActivity } from "./dashboard-assistant";

// The block "Assistant" of the start page (PILOT-F7.D20) in its states, checked with axe by `npm run test:stories`.

const DATES = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"];
const TODAY = DATES[DATES.length - 1];

function activity(options: { conversations?: number[]; enabled?: boolean; cost?: { spent: string; limit: string } | null } = {}): AssistantActivity {
  const counts = options.conversations ?? [3, 4, 2, 5, 3, 4, 2];
  const days = DATES.map((date, index) => ({ date, conversations: counts[index], solvedAlone: Math.max(0, counts[index] - 1), handedOver: counts[index] > 0 ? 1 : 0 }));
  const sum = (key: "conversations" | "solvedAlone" | "handedOver") => days.reduce((total, day) => total + day[key], 0);
  return {
    aiResults: {
      conversations: sum("conversations"),
      solvedAlone: sum("solvedAlone"),
      handedOver: sum("handedOver"),
      bookings: counts.some(Boolean) ? 3 : 0,
      days,
      costToday: options.cost === undefined ? { spent: "0.0012", limit: "1.0000" } : options.cost,
    },
    aiAgents: [{ id: "agent-1", enabled: options.enabled ?? true }],
  };
}

const meta: Meta = { title: "Start/Assistant", decorators: [(Story) => <div className="max-w-xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <AssistantBlock activity={activity()} today={TODAY} slug="alpha" canSetUp />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("heading", { name: "Assistant" })).toBeVisible();
    await expect(canvas.getByText("Answered by AI")).toBeVisible();
    await expect(canvas.getByText("Booked by AI")).toBeVisible();
    await expect(canvas.getByRole("meter", { name: "AI cost today" })).toHaveAttribute("aria-valuetext", "less than $0.01 of $1.00, 0% of the daily limit");
    await expect(canvas.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/t/alpha/inbox");
  },
};

/** A person without billing.read sees the numbers without the cost. */
export const WithoutCost: Story = {
  render: () => <AssistantBlock activity={activity({ cost: null })} today={TODAY} slug="alpha" canSetUp={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("meter")).toBeNull();
  },
};

/** The daily limit is used up: the meter is full and says so in words. */
export const LimitReached: Story = {
  render: () => <AssistantBlock activity={activity({ cost: { spent: "1.0042", limit: "1.0000" } })} today={TODAY} slug="alpha" canSetUp />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Limit reached: conversations go to people until midnight")).toBeVisible();
  },
};

/** The assistant is off: the block says so and offers its settings. */
export const Off: Story = {
  render: () => <AssistantBlock activity={activity({ enabled: false, conversations: [0, 0, 0, 0, 0, 0, 0], cost: null })} today={TODAY} slug="alpha" canSetUp />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The assistant is off.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Set up the assistant" })).toHaveAttribute("href", "/t/alpha/settings/assistant");
  },
};

/** On, but no one wrote this week. */
export const Empty: Story = {
  render: () => <AssistantBlock activity={activity({ conversations: [0, 0, 0, 0, 0, 0, 0], cost: null })} today={TODAY} slug="alpha" canSetUp />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No conversations in the last 7 days.")).toBeVisible();
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Assistant" state="loading" size="tall" /> };

/** The read failed: the block says so with Try again. */
export const Failed: Story = { render: () => <AssistantBlock activity={null} today={TODAY} slug="alpha" canSetUp /> };
