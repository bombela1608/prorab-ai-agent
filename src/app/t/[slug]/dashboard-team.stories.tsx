import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import { TeamToday, type TeamRows } from "./dashboard-team";
import { overflowsSideways, smallTargets } from "./phone-checks";

// The block "Team today" of the start page (PILOT-F7.D22) in its states, checked with axe by `npm run test:stories`.

const ROWS: TeamRows = [
  { employee: { id: "e1", fullName: "Amy Away" }, status: "AWAY", awayUntil: "2026-12-23", visits: 0 },
  { employee: { id: "e2", fullName: "Bob Busy" }, status: "WORKING", awayUntil: null, visits: 3 },
  { employee: { id: "e3", fullName: "Cleo Calm" }, status: "WORKING", awayUntil: null, visits: 1 },
  { employee: { id: "e4", fullName: "Dan Day-off" }, status: "OFF", awayUntil: null, visits: 0 },
];

const meta: Meta = { title: "Start/Team today", decorators: [(Story) => <div className="max-w-sm">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Data: Story = {
  render: () => <TeamToday rows={ROWS} slug="alpha" listHref="/t/alpha/team/employees" />,
  play: async ({ canvas }) => {
    // Each status has its word; away says the last day.
    const amy = canvas.getByRole("link", { name: /Amy Away/ });
    await expect(amy).toHaveTextContent("Away until December 23, 2026");
    await expect(amy).toHaveAttribute("href", "/t/alpha/team/employees?search=Amy+Away&employee=e1");
    await expect(canvas.getByRole("link", { name: /Bob Busy/ })).toHaveTextContent("3 visits today");
    await expect(canvas.getByRole("link", { name: /Bob Busy/ })).toHaveTextContent("Working");
    await expect(canvas.getByRole("link", { name: /Cleo Calm/ })).toHaveTextContent("1 visit today");
    await expect(canvas.getByRole("link", { name: /Dan Day-off/ })).toHaveTextContent("Off today");
    await expect(canvas.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/t/alpha/team/employees");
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
  render: () => <TeamToday rows={[]} slug="alpha" inviteHref="/t/alpha/team/members?invite=new" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No employees yet")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Invite someone" })).toHaveAttribute("href", "/t/alpha/team/members?invite=new");
  },
};

export const Loading: Story = { render: () => <DashboardBlock title="Team today" state="loading" size="tall" /> };

/** The block comes with the numbers; when they fail, it says so. */
export const Failed: Story = {
  render: () => <TeamToday rows={null} slug="alpha" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Team today could not be loaded.")).toBeVisible();
  },
};
