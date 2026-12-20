import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import type { SubjectType } from "@/generated/graphql/staff";
import { RecentActivity } from "./recent-activity";

// The block "Activity" of the dashboard (PILOT-F7.D10) in its states: data, empty, loading and failed.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const entry = (id: string, title: string, type: SubjectType, label: string, occurredAt: string) => ({
  id,
  title,
  occurredAt,
  actor: { name: "Ben Carter" },
  subject: { type, id: `${id}-subject`, label },
});

const meta = {
  component: RecentActivity,
  args: {
    slug: "alpha",
    zone: "America/Chicago",
    now: NOW,
    pages: { LEAD: true, SALES_ORDER: true, INVOICE: true },
    newLead: "/t/alpha/leads?lead=new",
    newOrder: "/t/alpha/orders/new",
    entries: [
      entry("a1", "Order SO-12: Completed", "SALES_ORDER", "SO-12", "2026-12-20T17:40:00Z"),
      entry("a2", "Invoice INV-7 issued", "INVOICE", "INV-7", "2026-12-20T16:05:00Z"),
      entry("a3", "Payment of $420.00 received", "PAYMENT", "$420.00", "2026-12-20T15:30:00Z"),
      entry("a4", "Lead: Won", "LEAD", "Jane Stone", "2026-12-19T21:00:00Z"),
    ],
  },
} satisfies Meta<typeof RecentActivity>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithActivity: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = canvas.getAllByRole("listitem");
    await expect(rows[0]).toHaveTextContent("Order SO-12: Completed");
    await expect(rows[0]).toHaveTextContent("Ben Carter · Dec 20, 11:40");
    await expect(canvas.getByRole("link", { name: "SO-12" })).toHaveAttribute("href", "/t/alpha/orders/a1-subject");
    // A payment has no page of its own: named, without a link.
    await expect(canvas.queryByRole("link", { name: "$420.00" })).toBeNull();
  },
};

export const WithoutPages: Story = {
  args: { pages: {} },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryAllByRole("link")).toHaveLength(0);
  },
};

export const Empty: Story = {
  args: { entries: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Nothing has happened yet. Create a lead or an order.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "New lead" })).toHaveAttribute("href", "/t/alpha/leads?lead=new");
    await expect(canvas.getByRole("link", { name: "New order" })).toHaveAttribute("href", "/t/alpha/orders/new");
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Activity could not be loaded.")).toBeVisible();
  },
};
