import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { CustomersBlock, type NewCustomers, type TopCustomers } from "./dashboard-customers";
import { overflowsSideways, smallTargets } from "./phone-checks";

// The block "Customers" of the start page (PILOT-F7.D23) in its states, checked with axe by `npm run test:stories`.

const MONTH = { from: "2026-12-01T06:00:00.000Z", to: "2026-12-22T06:00:00.000Z" };
const QUARTER = { from: "2026-09-23T05:00:00.000Z", to: "2026-12-22T06:00:00.000Z" };
const NEW: NewCustomers = { count: 6, change: "0.5000", ...MONTH };
const top = (rows: [string, string][]): TopCustomers =>
  rows.map(([name, amount], index) => ({ customer: { id: `c${index}`, displayName: name }, amount: { amount, currency: "USD" }, ...QUARTER }));

const meta: Meta = { title: "Start/Customers", decorators: [(Story) => <div className="max-w-sm">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => (
    <CustomersBlock
      slug="alpha"
      newCustomers={NEW}
      topCustomers={top([["Ann Lee", "50000"], ["Ben Ruiz", "40000"], ["Cat Dunn", "30000"], ["Dov Katz", "20000"], ["Eve Moss", "10000"]])}
      canImport
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText("New this month")).toBeVisible();
    await expect(canvas.getByText("Up 50% against the days before")).toBeVisible();
    // Each bar carries its sum and opens the customer.
    const ann = canvas.getByRole("link", { name: /^Ann Lee \$500\.00/ });
    await expect(ann).toHaveAttribute("href", "/t/alpha/customers/c0");
    await expect(canvas.getAllByRole("link", { name: /\$\d/ })).toHaveLength(5);
    await userEvent.click(canvas.getByText("Show as table"));
    await expect(within(canvas.getByRole("table", { name: "Paid the most in 90 days" })).getAllByRole("row")).toHaveLength(6);
  },
};

/** Without payment.read only the number shows. */
export const NumberOnly: Story = {
  render: () => <CustomersBlock slug="alpha" newCustomers={NEW} topCustomers={null} canImport={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("New this month")).toBeVisible();
    await expect(canvas.queryByText("Paid the most in 90 days")).toBeNull();
  },
};

/** On a phone (PILOT-F7.D27): every link a touch target, and nothing wider than the screen. */
export const Phone: Story = {
  ...Data,
  globals: { viewport: { value: "phone" } },
  decorators: [(Story) => <div className="w-[358px]">{Story()}</div>],
  play: async (context) => {
    await Data.play!(context);
    await expect(smallTargets(context.canvasElement)).toEqual([]);
    await expect(overflowsSideways(context.canvasElement.querySelector("section")!)).toBe(false);
  },
};

export const Empty: Story = {
  render: () => <CustomersBlock slug="alpha" newCustomers={{ count: 0, change: null, ...MONTH }} topCustomers={[]} canImport />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No customers yet")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Import customers" })).toHaveAttribute("href", "/t/alpha/customers/import");
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Customers" state="loading" size="tall" /> };

export const Failed: Story = {
  render: () => <CustomersBlock slug="alpha" newCustomers={null} topCustomers={null} failed canImport={false} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Customers could not be loaded.")).toBeVisible();
  },
};
