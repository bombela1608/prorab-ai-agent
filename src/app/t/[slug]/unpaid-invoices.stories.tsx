import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { UnpaidInvoices } from "./unpaid-invoices";

// The block "Unpaid invoices" of the dashboard (PILOT-F7.D8) in its states: data, empty, loading and failed.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const invoice = (id: string, number: string, customer: string, balance: string, dueAt: string, isOverdue: boolean) => ({
  id,
  number,
  dueAt,
  isOverdue,
  customer: { displayName: customer },
  balance: { amount: balance, currency: "USD" },
  order: null,
});

const meta = {
  component: UnpaidInvoices,
  args: {
    slug: "alpha",
    zone: "America/Chicago",
    now: NOW,
    canCreate: true,
    invoices: [
      invoice("i1", "INV-1041", "Jane Stone", "42000", "2026-12-12T05:59:59Z", true),
      invoice("i2", "INV-1044", "Kim Park", "18500", "2026-12-17T05:59:59Z", true),
      invoice("i3", "INV-1050", "Rachel Moss", "128000", "2027-01-02T05:59:59Z", false),
    ],
  },
} satisfies Meta<typeof UnpaidInvoices>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithInvoices: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = canvas.getAllByRole("listitem");
    await expect(rows[0]).toHaveTextContent("INV-1041");
    await expect(rows[0]).toHaveTextContent("Overdue");
    await expect(rows[0]).toHaveTextContent("December 11, 2026 · 9 days late");
    await expect(canvas.getByRole("link", { name: /INV-1041/ })).toHaveAttribute("href", "/t/alpha/invoices/i1");
    await expect(rows[2]).not.toHaveTextContent("Overdue");
  },
};

export const Empty: Story = {
  args: { invoices: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Nothing unpaid.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Create invoice" })).toHaveAttribute("href", "/t/alpha/invoices/new");
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Unpaid invoices could not be loaded.")).toBeVisible();
  },
};
