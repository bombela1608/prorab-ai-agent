import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor } from "storybook/test";
import { DemoBanner } from "./demo-banner";
import { SHOW_AROUND_EVENT } from "./demo-tour-events";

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

/** With the tour of the demo (PILOT-F11): "Show me around" sends the event that starts the tour again. */
export const ShowAround: Story = {
  args: { showAround: true },
  play: async ({ canvas }) => {
    const heard = fn();
    window.addEventListener(SHOW_AROUND_EVENT, heard);
    try {
      await userEvent.click(canvas.getByRole("button", { name: "Show me around" }));
      await expect(heard).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(SHOW_AROUND_EVENT, heard);
    }
  },
};

export const ShowAroundPhone: Story = { args: { showAround: true }, globals: { viewport: { value: "phone" } } };
