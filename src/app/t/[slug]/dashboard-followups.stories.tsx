import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { FollowUps, type FollowUpLeads } from "./dashboard-followups";

// The block Follow up of the dashboard (PILOT-F7.D18) in its states: data, empty, loading and failed.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY_MS).toISOString();
const lead = (id: string, name: string, stage: string, days: number, customer: string | null = null) => ({
  id,
  contactName: name,
  contactPhone: null,
  contactEmail: null,
  updatedAt: ago(days),
  customer: customer ? { displayName: customer } : null,
  stage: { name: stage },
});
const LEADS: FollowUpLeads = { totalCount: 7, nodes: [lead("l1", "Jane Stone", "Contacted", 9, "Stone Homes"), lead("l2", "Kim Park", "New", 4)] };
const TASKS = [
  { id: "t1", version: 1, title: "Call back about the roof", subject: { type: "LEAD" as const, id: "l3", label: "Rachel Moss" }, assignee: null, dueAt: ago(2), doneAt: null, createdAt: ago(5) },
];

const meta = { component: FollowUps, args: { slug: "alpha", leads: LEADS, tasks: TASKS, now: NOW, canAddTask: true } } satisfies Meta<typeof FollowUps>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithRows: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("8 to follow up")).toBeVisible();
    const rows = canvas.getAllByRole("listitem");
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent("Stone Homes · Contacted · 9 days without contact");
    await expect(canvas.getByRole("link", { name: /^Jane Stone/ })).toHaveAttribute("href", "/t/alpha/leads/l1");
    await expect(canvas.getByRole("link", { name: /^Add task.*Jane Stone$/ })).toHaveAttribute("href", "/t/alpha/leads/l1?task=new");
    await expect(rows[2]).toHaveTextContent("Rachel Moss · 2 days late");
  },
};

export const Empty: Story = {
  args: { leads: { totalCount: 0, nodes: [] }, tasks: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No one is waiting for a follow-up")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { leads: null },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Follow up could not be loaded.")).toBeVisible();
  },
};
