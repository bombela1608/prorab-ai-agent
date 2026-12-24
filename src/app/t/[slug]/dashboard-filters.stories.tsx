import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { DashboardNumbers } from "./dashboard-numbers";
import { DashboardFilters } from "./dashboard-filters";
import { numberHrefs } from "./dashboard-links";

// The choice of period and location at the top of the start page (PILOT-F7.D25), checked with axe by
// `npm run test:stories`. It has no empty, loading or error state of its own: the blocks below show theirs.

const LOCATIONS = [
  { id: "loc-north", name: "North" },
  { id: "loc-south", name: "South" },
];

const meta: Meta = { title: "Start/Period and location" };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <DashboardFilters base="/t/alpha" cookie="dashboard-member" period="month" locationId={null} locations={LOCATIONS} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "This month" })).toHaveAttribute("aria-current", "true");
    await expect(canvas.getByRole("link", { name: "Last 30 days" })).toHaveAttribute("href", "/t/alpha?period=last30");
    await expect(canvas.getByRole("combobox", { name: "Location" })).toHaveValue("");
  },
};

/** One location chosen: the links keep it, and New leads say that they are of all locations. */
export const OneLocation: Story = {
  render: () => (
    <div className="space-y-4">
      <DashboardFilters base="/t/alpha" cookie="dashboard-member" period="quarter" locationId="loc-south" locations={LOCATIONS} />
      <DashboardNumbers
        title="This quarter"
        hrefs={numberHrefs("alpha", { from: "2026-10-01", to: "2026-12-20" }, "loc-south")}
        oneLocation
        numbers={{
          revenue: { amount: "1250000", currency: "USD" },
          revenueChange: "0.1",
          activeOrders: 4,
          newLeads: 7,
          newLeadsChange: null,
          unpaid: { amount: "0", currency: "USD" },
          overdue: { amount: "0", currency: "USD" },
          attention: [],
          weeks: [],
          pipeline: [],
          topUnpaid: [],
          recentActivity: [],
          cashWeek: [],
          conversion: null,
        } as never}
      />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "This week" })).toHaveAttribute("href", "/t/alpha?period=week&location=loc-south");
    await expect(canvas.getByRole("combobox", { name: "Location" })).toHaveValue("loc-south");
    await expect(canvas.getByRole("heading", { name: "This quarter" })).toBeVisible();
    await expect(canvas.getByText("New leads: all locations")).toBeVisible();
    // Each number opens its list with the same period and location (#433); leads have no location.
    await expect(canvas.getByRole("link", { name: /^Revenue/ })).toHaveAttribute("href", "/t/alpha/payments?from=2026-10-01&to=2026-12-20&location=loc-south");
    await expect(canvas.getByRole("link", { name: /^Active orders/ })).toHaveAttribute("href", "/t/alpha/orders?view=all&status=ACTIVE&location=loc-south");
    await expect(canvas.getByRole("link", { name: /^New leads/ })).toHaveAttribute("href", "/t/alpha/leads?view=list&from=2026-10-01&to=2026-12-20&step=created");
    await expect(canvas.getByRole("link", { name: /^Unpaid/ })).toHaveAttribute("href", "/t/alpha/invoices?view=open&location=loc-south");
  },
};

/** A person with one location has nothing to choose there: only the periods show. */
export const SingleLocation: Story = {
  render: () => <DashboardFilters base="/t/alpha" cookie="dashboard-member" period="week" locationId={null} locations={[LOCATIONS[0]]} />,
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("combobox")).toBeNull();
    await expect(canvas.getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
  },
};

/** On the phone the choices wrap onto a second line: none is cut off at the edge. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  render: () => (
    <div className="w-[358px]">
      <DashboardFilters base="/t/alpha" cookie="dashboard-member" period="last30" locationId={null} locations={LOCATIONS} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const nav = canvasElement.querySelector("nav")!;
    const row = nav.querySelector("div")!;
    // The row wraps inside its place; every choice is whole, and nothing pushes the place wider.
    await expect(getComputedStyle(row).flexWrap).toBe("wrap");
    const place = nav.getBoundingClientRect();
    await expect(place.width).toBeLessThanOrEqual(358);
    for (const choice of Array.from(row.querySelectorAll("a, select"))) await expect(choice.getBoundingClientRect().right).toBeLessThanOrEqual(place.right);
    for (const link of Array.from(nav.querySelectorAll("a"))) await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  },
};
