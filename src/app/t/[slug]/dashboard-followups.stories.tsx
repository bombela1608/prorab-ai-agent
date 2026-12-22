import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { FollowUps, type FollowUpLeads, type LateTasks } from "./dashboard-followups";

// The block Follow up of the dashboard (PILOT-F7.D18) in its states: data, more than it shows (#562), empty, loading and
// failed.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY_MS).toISOString();
const lead = (id: string, name: string, stage: string, days: number, customer: string | null = null) => ({
  id,
  contactName: name,
  contactPhone: null,
  contactEmail: null,
  lastActivityAt: ago(days),
  customer: customer ? { displayName: customer } : null,
  stage: { name: stage },
});
const LEADS: FollowUpLeads = { totalCount: 2, nodes: [lead("l1", "Jane Stone", "Contacted", 9, "Stone Homes"), lead("l2", "Kim Park", "New", 4)] };
const task = (id: string, title: string, label: string, days: number) => ({ id, title, subject: { type: "LEAD" as const, id: `l-${id}`, label }, dueAt: ago(days), doneAt: null });
const LATE: LateTasks = { totalCount: 1, nodes: [task("t1", "Call back about the roof", "Rachel Moss", 2)] };

const meta = { component: FollowUps, args: { slug: "alpha", leads: LEADS, late: LATE, now: NOW, canAddTask: true } } satisfies Meta<typeof FollowUps>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithRows: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("3 to follow up")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: /^See all/ })).toBeNull();
    const rows = canvas.getAllByRole("listitem");
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent("Stone Homes · Contacted · 9 days without contact");
    await expect(canvas.getByRole("link", { name: /^Jane Stone/ })).toHaveAttribute("href", "/t/alpha/leads/l1");
    await expect(canvas.getByRole("link", { name: /^Add task.*Jane Stone$/ })).toHaveAttribute("href", "/t/alpha/leads/l1?task=new");
    await expect(rows[2]).toHaveTextContent("Rachel Moss · 2 days late");
  },
};

// The badge counts all that the server finds, and "See all" opens each list that holds more than the rows (#562).
export const MoreThanShown: Story = {
  args: { leads: { ...LEADS, totalCount: 7 }, late: { totalCount: 9, nodes: LATE.nodes } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("16 to follow up")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "See all 7 leads" })).toHaveAttribute("href", "/t/alpha/leads?view=list&stale=1");
    await expect(canvas.getByRole("link", { name: "See all 9 late tasks" })).toHaveAttribute("href", "/t/alpha/tasks");
  },
};

export const Phone: Story = { ...MoreThanShown, globals: { viewport: { value: "phone" } } };

export const Empty: Story = {
  args: { leads: { totalCount: 0, nodes: [] }, late: { totalCount: 0, nodes: [] } },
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
