import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent } from "storybook/test";
import { TaskList } from "./task-list";
import type { TaskRow } from "./task-model";

// The task list of PILOT-F9 in its states, checked with axe by `npm run test:stories`.

const NOW = Date.parse("2026-12-19T18:00:00Z");
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();

const rows: TaskRow[] = [
  { id: "1", version: 1, title: "Call about the declined quote", subject: { type: "LEAD", id: "l1", label: "J. Stone" }, assignee: { id: "m1", name: "Ben Carter" }, dueAt: at(20), doneAt: null, createdAt: at(-1) },
  { id: "2", version: 1, title: "Decide: late cancelling", subject: { type: "SALES_ORDER", id: "o1", label: "SO-512" }, assignee: { id: "m1", name: "Ben Carter" }, dueAt: at(-2), doneAt: null, createdAt: at(-30) },
  { id: "3", version: 1, title: "Give back $50.00", subject: { type: "SALES_ORDER", id: "o2", label: "SO-498" }, assignee: null, dueAt: null, doneAt: null, createdAt: at(-50) },
];

const done: TaskRow[] = [{ ...rows[2], id: "4", title: "Order filters for the van", subject: null, doneAt: at(-1) }];

const meta = {
  title: "Tasks/List",
  component: TaskList,
  args: { slug: "alpha", rows, zone: "America/Los_Angeles", now: NOW, canManage: true, onFinish: fn(), onReopen: fn(), onEdit: fn(), empty: <p className="p-3">No open tasks.</p> },
} satisfies Meta<typeof TaskList>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Late tasks are on top and marked; finishing and opening a task are buttons with words. */
export const Open: Story = {
  play: async ({ canvas, args }) => {
    const titles = canvas.getAllByRole("button", { name: /^(Call|Decide|Give)/ });
    await expect(titles[0]).toHaveTextContent("Decide: late cancelling");
    await expect(canvas.getAllByText(/· late/)[0]).toHaveTextContent("Today, 08:00 · late");
    // The toggle says what it does, not only a round mark that reads like an empty field (#357).
    const finish = canvas.getByRole("button", { name: "Mark done: Give back $50.00" });
    await expect(finish).toHaveTextContent("Mark done");
    await userEvent.click(finish);
    await expect(args.onFinish).toHaveBeenCalledWith(rows[2]);
  },
};

export const Done: Story = {
  args: { rows: done },
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Open again: Order filters for the van" }));
    await expect(args.onReopen).toHaveBeenCalled();
  },
};

/** A task whose record may be hidden from the person cannot be opened again here (#225). */
export const KeepsHiddenRecord: Story = {
  args: { rows: done, mayChange: () => false },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: /Open again/ })).toBeNull();
  },
};

/** On the page of a record, without the column of the record. */
export const OnRecord: Story = { args: { showAbout: false } };

/** A person who may only read tasks. */
export const ReadOnly: Story = { args: { canManage: false } };

export const Empty: Story = { args: { rows: [] } };

export const Phone: Story = { globals: { viewport: { value: "phone" } } };
