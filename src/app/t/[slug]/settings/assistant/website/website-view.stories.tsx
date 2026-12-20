import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { embedCode, seenState } from "./website-parts";
import { WebsiteCode } from "./website-view";

// The code block of the website chat (PILOT-F3.3): seen on a website in the last day, or not, always in words. Checked
// with axe by `npm run test:stories`.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const CODE = embedCode("https://widget.prorabagent.com", "wk_example");

const meta: Meta = { title: "Settings/Website chat code", decorators: [(Story) => <div className="max-w-2xl">{Story()}</div>] };
export default meta;
type Story = StoryObj;

export const Seen: Story = {
  render: () => <WebsiteCode code={CODE} seen={seenState(new Date(NOW - 3_600_000).toISOString(), NOW, "America/Chicago")} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText(CODE)).toBeVisible();
    await expect(canvas.getByText("Seen on your website")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Copy code" })).toBeEnabled();
  },
};

export const NotSeen: Story = {
  render: () => <WebsiteCode code={CODE} seen={seenState(null, NOW, "America/Chicago")} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Not seen yet")).toBeVisible();
    await expect(canvas.getByText(/^The chat was not loaded on an allowed website in the last 24 hours\./)).toBeVisible();
  },
};
