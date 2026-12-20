import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { LeadsByStage } from "./dashboard-pipeline";

// The block "Leads by stage" of the start page (PILOT-F7.D6) in its states, checked with axe by `npm run test:stories`.

const STAGES = ["New", "Contacted", "Qualified", "Quoted", "Won", "Lost"];
const pipeline = (counts: number[]) => STAGES.map((name, index) => ({ stage: { id: `stage-${index}`, name }, count: counts[index] }));

const meta: Meta = { title: "Start/Leads by stage", decorators: [(Story) => <div className="max-w-sm">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <LeadsByStage pipeline={pipeline([6, 4, 3, 2, 4, 1])} slug="alpha" />,
  play: async ({ canvas }) => {
    // One row per stage in order, each with its count and share in words, opening the list of the stage.
    const new_ = canvas.getByRole("link", { name: /^New 6 leads\s*· 30%$/ });
    await expect(new_).toHaveAttribute("href", "/t/alpha/leads?view=list&stage=stage-0");
    await expect(canvas.getByRole("link", { name: /^Lost 1 lead\s*· 5%$/ })).toBeVisible();
    await userEvent.click(canvas.getByText("Show as table"));
    const table = within(canvas.getByRole("table", { name: "Leads by stage" }));
    await expect(table.getAllByRole("row")).toHaveLength(7);
    await expect(table.getByRole("row", { name: "Contacted 4 20%" })).toBeVisible();
  },
};

export const Empty: Story = {
  render: () => <LeadsByStage pipeline={pipeline([0, 0, 0, 0, 0, 0])} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No leads yet")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "New lead" })).toHaveAttribute("href", "/t/alpha/leads?lead=new");
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Leads by stage" state="loading" /> };

/** The block comes with the numbers; when they fail, it says so with Try again. */
export const Failed: Story = {
  render: () => <LeadsByStage pipeline={null} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Leads by stage could not be loaded.")).toBeVisible();
  },
};
