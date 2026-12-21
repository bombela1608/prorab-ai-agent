import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import type { PaymentMethod, PaymentStatus } from "@/generated/graphql/staff";
import { RecentPayments } from "./recent-payments";

// The block "Recent payments" of the dashboard (PILOT-F7.D9) in its states: data, empty, loading and failed.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const payment = (id: string, customer: string, amount: string, method: PaymentMethod, status: PaymentStatus, createdAt: string, invoice: string | null, order: string | null) => ({
  id,
  status,
  method,
  createdAt,
  customer: { id: `c-${id}`, displayName: customer },
  amount: { amount, currency: "USD" },
  order: order ? { id: order } : null,
  allocations: invoice ? [{ invoice: { id: invoice } }] : [],
});

const meta = {
  component: RecentPayments,
  args: {
    slug: "alpha",
    zone: "America/Chicago",
    now: NOW,
    canRecord: true,
    pages: { invoices: true, orders: true, customers: true },
    payments: [
      payment("p1", "Jane Stone", "42000", "CARD", "SUCCEEDED", "2026-12-20T16:30:00Z", "i1", "o1"),
      payment("p2", "Kim Park", "18500", "CHECK", "DISPUTED", "2026-12-19T15:00:00Z", "i2", null),
      payment("p3", "Rachel Moss", "60000", "CASH", "SUCCEEDED", "2026-12-18T20:15:00Z", null, "o3"),
    ],
  },
} satisfies Meta<typeof RecentPayments>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithPayments: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = canvas.getAllByRole("listitem");
    await expect(rows[0]).toHaveTextContent("Jane Stone");
    await expect(rows[0]).toHaveTextContent("Card");
    await expect(rows[0]).toHaveTextContent("$420.00");
    await expect(rows[0]).toHaveTextContent("Dec 20, 10:30");
    await expect(rows[0]).not.toHaveTextContent("Disputed");
    await expect(rows[1]).toHaveTextContent("Disputed");
    await expect(canvas.getByRole("link", { name: /Jane Stone/ })).toHaveAttribute("href", "/t/alpha/invoices/i1");
    await expect(canvas.getByRole("link", { name: /Rachel Moss/ })).toHaveAttribute("href", "/t/alpha/orders/o3");
  },
};

export const WithoutPages: Story = {
  args: { pages: { invoices: false, orders: false, customers: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole("listitem")[0]).toHaveTextContent("Jane Stone");
    await expect(canvas.queryByRole("link", { name: /Jane Stone/ })).toBeNull();
  },
};

export const Empty: Story = {
  args: { payments: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No payments yet")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Record a payment" })).toHaveAttribute("href", "/t/alpha/invoices?view=open");
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Recent payments could not be loaded.")).toBeVisible();
  },
};
