import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { DashboardLiveStatus } from "./dashboard-live";

// The header of the start page while its blocks are live (PILOT-F7.D26), checked with axe by `npm run test:stories`.
// It has no empty or error state of its own: the blocks show theirs. "Not live" is its state of a lost connection.

const AT = "2026-12-20T18:04:00.000Z";
const ZONE = "America/Chicago";

const meta: Meta = { title: "Start/Live updates" };
export default meta;
type Story = StoryObj<{ onRefresh: () => void }>;

export const Live: Story = {
  args: { onRefresh: fn() },
  render: (args) => <DashboardLiveStatus updatedAt={AT} zone={ZONE} live pending={false} onRefresh={args.onRefresh} />,
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Updated 12:04");
    await expect(canvas.queryByText("Not live")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Refresh" }));
    await expect(args.onRefresh).toHaveBeenCalledOnce();
  },
};

/** The connection is lost: the time of the data that is still shown, and the word. */
export const NotLive: Story = {
  render: () => <DashboardLiveStatus updatedAt={AT} zone={ZONE} live={false} pending={false} onRefresh={() => undefined} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Not live");
    await expect(canvas.getByRole("status")).toHaveTextContent("Updated 12:04");
  },
};

/** Loading again: the button waits, the time stays until the new one is there. */
export const Loading: Story = {
  render: () => <DashboardLiveStatus updatedAt={AT} zone={ZONE} live pending onRefresh={() => undefined} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Refresh" })).toBeDisabled();
  },
};

export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  render: () => (
    <div className="w-[358px]">
      <DashboardLiveStatus updatedAt={AT} zone={ZONE} live={false} pending={false} onRefresh={() => undefined} />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Refresh" }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  },
};
