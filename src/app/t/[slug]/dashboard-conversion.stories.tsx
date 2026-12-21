import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { ConversionFunnel } from "./dashboard-conversion";

// The block "Last 30 days" of the start page (PILOT-F7.D16) in its states, checked with axe by `npm run test:stories`.

const DAYS = { from: "2026-11-21", to: "2026-12-20" };

const meta: Meta = { title: "Start/Last 30 days", decorators: [(Story) => <div className="max-w-xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <ConversionFunnel conversion={{ ...DAYS, leads: 24, quoted: 11, won: 5 }} slug="alpha" />,
  play: async ({ canvas }) => {
    const quoted = canvas.getByRole("link", { name: /^Quote sent/ });
    await expect(quoted).toHaveTextContent("11 leads");
    await expect(quoted).toHaveTextContent("46%");
    await expect(quoted).toHaveAttribute("href", "/t/alpha/leads?view=list&from=2026-11-21&to=2026-12-20&step=quoted");
  },
};

/** A person who may not read quotes sees leads created and won only. */
export const WithoutQuotes: Story = {
  render: () => <ConversionFunnel conversion={{ ...DAYS, leads: 24, quoted: null, won: 5 }} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("link", { name: /^Quote sent/ })).toBeNull();
    await expect(canvas.getByRole("link", { name: /^Won/ })).toBeVisible();
  },
};

export const Empty: Story = {
  render: () => <ConversionFunnel conversion={{ ...DAYS, leads: 0, quoted: 0, won: 0 }} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No leads in the last 30 days")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "New lead" })).toHaveAttribute("href", "/t/alpha/leads?lead=new");
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Last 30 days" state="loading" size="tall" /> };

/** The block comes with the numbers; when they fail, it says so with Try again. */
export const Failed: Story = { render: () => <ConversionFunnel conversion={null} slug="alpha" /> };
