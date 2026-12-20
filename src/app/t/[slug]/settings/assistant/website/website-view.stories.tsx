import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { WidgetCode } from "./website-view";

// The code for the website and its check (PILOT-F3.3): seen in the last 24 hours, not seen, and no widget yet.

const NOW = Date.parse("2026-12-20T18:00:00Z");

const meta = {
  component: WidgetCode,
  args: {
    widgetOrigin: "https://widget.prorabagent.com",
    zone: "America/Chicago",
    now: NOW,
    widget: { publicKey: "wk_abc123", lastSeenAt: "2026-12-20T16:30:00Z" },
  },
} satisfies Meta<typeof WidgetCode>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Seen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('<script src="https://widget.prorabagent.com/widget.js?key=wk_abc123" defer></script>')).toBeVisible();
    await expect(canvas.getByText("Seen on a website")).toBeVisible();
    await expect(canvas.getByText("Last seen Dec 20, 10:30.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Copy code" }));
  },
};

export const NotSeen: Story = {
  args: { widget: { publicKey: "wk_abc123", lastSeenAt: "2026-12-18T16:30:00Z" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Not seen yet")).toBeVisible();
    await expect(canvas.getByText(/not loaded on an allowed website in the last 24 hours/)).toBeVisible();
  },
};

export const NoWidgetYet: Story = {
  args: { widget: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Save the settings to get the code.")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Copy code" })).toBeNull();
  },
};
