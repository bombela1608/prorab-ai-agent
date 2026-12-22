import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { AssistantResults } from "./results";

// The results of AI (PILOT-F3.7, #411) in their states, checked with axe by `npm run test:stories`.

const meta = { component: AssistantResults, args: { results: { conversations: 42, solvedAlone: 29 } } } satisfies Meta<typeof AssistantResults>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A week with conversations: both numbers, and the share solved alone. */
export const Week: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("heading", { name: "Last 7 days" })).toBeVisible();
    await expect(canvas.getByText("Conversations")).toBeVisible();
    await expect(canvas.getByText("42")).toBeVisible();
    await expect(canvas.getByText("Solved by AI alone")).toBeVisible();
    await expect(canvas.getByText("29")).toBeVisible();
    await expect(canvas.getByText("69% of the conversations")).toBeVisible();
  },
};

/** The same on a phone: the cards are one under the other. */
export const Phone: Story = { ...Week, globals: { viewport: { value: "phone" } } };

/** A week without conversations says so in place of zeros. */
export const NoConversations: Story = {
  args: { results: { conversations: 0, solvedAlone: 0 } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No conversations in the last 7 days.")).toBeVisible();
    await expect(canvas.queryByText("Solved by AI alone")).toBeNull();
  },
};
