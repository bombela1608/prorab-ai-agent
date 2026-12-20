import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent } from "storybook/test";
import { MyTasksList } from "./my-tasks";
import type { TaskRow } from "./tasks/task-model";

// "My tasks" of the first screen (PILOT-F7, #488) in its states, checked with axe by `npm run test:stories`.

const NOW = Date.parse("2026-12-19T18:00:00Z");
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
const me = { id: "m1", name: "Ben Carter" };

const rows: TaskRow[] = [
  { id: "1", version: 1, title: "Call about the declined quote", subject: { type: "LEAD", id: "l1", label: "J. Stone" }, assignee: me, dueAt: at(48), doneAt: null, createdAt: at(-1) },
  { id: "2", version: 1, title: "Decide: late cancelling", subject: { type: "SALES_ORDER", id: "o1", label: "SO-512" }, assignee: me, dueAt: at(-2), doneAt: null, createdAt: at(-30) },
  { id: "3", version: 1, title: "Give back $50.00", subject: null, assignee: me, dueAt: null, doneAt: null, createdAt: at(-50) },
  { id: "4", version: 1, title: "Send the photos of the job", subject: { type: "SALES_ORDER", id: "o2", label: "SO-498" }, assignee: me, dueAt: at(2), doneAt: null, createdAt: at(-5) },
];

const meta = {
  title: "Dashboard/My tasks",
  component: MyTasksList,
  args: { slug: "alpha", rows, zone: "America/Los_Angeles", now: NOW, canManage: true, onFinish: fn() },
} satisfies Meta<typeof MyTasksList>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Late first with the word "Late", then due today, then the rest; the badge counts the late ones; a checkbox finishes. */
export const WithTasks: Story = {
  play: async ({ canvas, args }) => {
    const items = canvas.getAllByRole("listitem");
    await expect(items[0]).toHaveTextContent("Decide: late cancelling");
    await expect(items[0]).toHaveTextContent("Late · Today, 08:00");
    await expect(items[1]).toHaveTextContent("Send the photos of the job");
    await expect(canvas.getByText("1 late")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/t/alpha/tasks");
    await userEvent.click(canvas.getByRole("checkbox", { name: "Mark done: Give back $50.00" }));
    await expect(args.onFinish).toHaveBeenCalledWith(rows[2]);
  },
};

/** Nothing open: the empty state offers to add a task. */
export const Empty: Story = {
  args: { rows: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Nothing waits for you.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Add a task" })).toHaveAttribute("href", "/t/alpha/tasks?task=new");
  },
};

/** A person who may not change tasks sees them without checkboxes. */
export const ReadOnly: Story = {
  args: { canManage: false },
  play: async ({ canvas }) => {
    await expect(canvas.queryAllByRole("checkbox")).toHaveLength(0);
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("My tasks could not be loaded.")).toBeVisible();
  },
};
