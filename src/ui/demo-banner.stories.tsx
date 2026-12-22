import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor } from "storybook/test";
import { DemoBanner } from "./demo-banner";

const meta = {
  component: DemoBanner,
  args: { websiteUrl: "https://prorabagent.com/", endSession: fn(async () => undefined), go: fn() },
} satisfies Meta<typeof DemoBanner>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};
export const Phone: Story = { globals: { viewport: { value: "phone" } } };

/** "Create your company" ends the demo session, then opens the sign-up. */
export const CreateCompany: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Create your company" }));
    await waitFor(() => expect(args.go).toHaveBeenCalledWith("/account/sign-up"));
    await expect(args.endSession).toHaveBeenCalledOnce();
  },
};

/** "Leave the demo" ends the demo session, then opens the website. */
export const Leave: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Leave the demo" }));
    await waitFor(() => expect(args.go).toHaveBeenCalledWith("https://prorabagent.com/"));
    await expect(args.endSession).toHaveBeenCalledOnce();
  },
};
