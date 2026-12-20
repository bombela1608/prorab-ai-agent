import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { DashboardQuotes } from "./dashboard-quotes";

// The block "Quotes with customers" of the dashboard (PILOT-F7.D15, #525) in its states: data, empty, loading, failed.

// December 20, 2026, 12:00 in Chicago.
const NOW = Date.parse("2026-12-20T18:00:00Z");
const quote = (id: string, number: string, customer: string, total: string, sentAt: string, validUntil: string, viewedAt: string | null, status = "SENT") => ({
  id,
  number,
  status: status as "SENT",
  sentAt,
  viewedAt,
  validUntil,
  customer: { id: `c-${id}`, displayName: customer },
  total: { amount: total, currency: "USD" },
});

const meta = {
  component: DashboardQuotes,
  args: {
    slug: "alpha",
    zone: "America/Chicago",
    now: NOW,
    canOpen: true,
    newQuote: "/t/alpha/customers",
    total: 3,
    quotes: [
      quote("q3", "Q-1007", "Rachel Moss", "98000", "2026-12-19T16:00:00Z", "2027-01-18", null),
      quote("q1", "Q-1002", "Jane Stone", "42000", "2026-12-10T16:00:00Z", "2026-12-22", "2026-12-11T09:00:00Z"),
      quote("q2", "Q-1004", "Kim Park", "18500", "2026-12-15T16:00:00Z", "2027-01-14", null),
      quote("q4", "Q-1009", "Ann Lee", "5000", "2026-12-18T16:00:00Z", "2027-01-17", null, "PENDING_APPROVAL"),
    ],
  },
} satisfies Meta<typeof DashboardQuotes>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithQuotes: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = canvas.getAllByRole("listitem");
    // Oldest sent first; a quote to approve is not here (D11).
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent("Q-1002");
    await expect(rows[0]).toHaveTextContent("Sent 10 days ago · 2 days left");
    await expect(rows[0]).toHaveTextContent("Opened");
    await expect(rows[0]).toHaveTextContent("Ends soon");
    await expect(rows[1]).toHaveTextContent("Not opened");
    await expect(rows[1]).not.toHaveTextContent("Ends soon");
    await expect(canvas.getByRole("link", { name: /Q-1002/ })).toHaveAttribute("href", "/t/alpha/quotes/q1");
    await expect(canvas.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/t/alpha/quotes?view=open");
    await expect(canvas.getByText("3 waiting")).toBeVisible();
  },
};

export const WithoutQuotePages: Story = {
  args: { canOpen: false, newQuote: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

export const Empty: Story = {
  args: { quotes: [], total: 0 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No quotes are waiting")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "New quote" })).toHaveAttribute("href", "/t/alpha/customers");
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Quotes with customers could not be loaded.")).toBeVisible();
  },
};
