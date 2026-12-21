import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { DashboardBlock } from "./dashboard-block";

const rows = ["SO-1041 · On hold for more than 3 days", "INV-2207 · Overdue", "Maria Perez · Waits for an answer"];

const meta = {
  component: DashboardBlock,
  args: {
    title: "Needs attention",
    href: "#",
    size: "short",
    children: (
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row} className="px-4 py-3 text-text">
            {row}
          </li>
        ))}
      </ul>
    ),
  },
} satisfies Meta<typeof DashboardBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithData: Story = {};
export const WithBadge: Story = { args: { title: "My tasks", badge: <span className="rounded-full bg-danger px-2 text-sm text-on-brand">2 late</span> } };
export const Empty: Story = { args: { empty: { text: "Nothing waits for you.", action: <a href="#" className="font-medium text-brand underline">Add a task</a> } } };
export const Loading: Story = { args: { state: "loading" } };
export const Failed: Story = { args: { state: "error", reference: "req_01J8Z" } };
export const OwnLinkText: Story = { args: { title: "Today's visits", linkLabel: "Open calendar", size: "tall" } };
