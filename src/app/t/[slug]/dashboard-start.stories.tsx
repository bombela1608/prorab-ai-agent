import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { Button } from "@/ui/button";
import { GettingStartedView } from "./dashboard-start";
import type { GettingStartedCard } from "./dashboard-start-model";

// The card Getting started of the dashboard (PILOT-F7.D19) in its states: some steps done, none done, loading and
// failed. A finished or hidden card shows nothing.

const KEYS = ["COMPANY", "SERVICE", "TEAM", "CUSTOMER", "CHAT", "INVOICE"] as const;
const URLS = { COMPANY: "settings/locations", SERVICE: "services", TEAM: "team/members", CUSTOMER: "leads", CHAT: "settings/knowledge", INVOICE: "invoices" };
const card = (done: number, hidden = false): GettingStartedCard => ({
  hidden,
  steps: KEYS.map((key, index) => ({ key, done: index < done, url: `/t/alpha/${URLS[key]}` })),
});

const meta = { component: GettingStartedView, args: { card: card(3), hide: <Button touch>Hide</Button> } } satisfies Meta<typeof GettingStartedView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SomeDone: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("3 of 6 done")).toBeVisible();
    const rows = canvas.getAllByRole("listitem");
    await expect(rows).toHaveLength(6);
    await expect(rows[0]).toHaveTextContent("Done");
    await expect(rows[3]).not.toHaveTextContent("Done");
    await expect(canvas.getByRole("link", { name: "Add a lead" })).toHaveAttribute("href", "/t/alpha/leads");
    await expect(canvas.getByRole("button", { name: "Hide" })).toBeVisible();
  },
};

export const NoneDone: Story = {
  args: { card: card(0) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("0 of 6 done")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Add the address" })).toBeVisible();
  },
};

export const Finished: Story = {
  args: { card: card(6) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByText("Getting started")).toBeNull();
  },
};

export const Hidden: Story = {
  args: { card: card(2, true) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByText("Getting started")).toBeNull();
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { card: null },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Getting started could not be loaded.")).toBeVisible();
  },
};
