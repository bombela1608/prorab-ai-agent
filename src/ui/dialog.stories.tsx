import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen } from "storybook/test";
import { Button } from "./button";
import { Dialog } from "./dialog";

const meta = {
  component: Dialog,
  args: { open: true, onOpenChange: () => undefined, title: "Leave this page?" },
} satisfies Meta<typeof Dialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Question: Story = {
  args: {
    description: "What you typed is not saved.",
    actions: (
      <>
        <Button>Stay</Button>
        <Button tone="primary">Leave page</Button>
      </>
    ),
  },
};
export const Destructive: Story = {
  args: {
    title: "Archive Bellevue?",
    destructive: true,
    description: "Bellevue no longer takes bookings. Past visits stay.",
    actions: (
      <>
        <Button>Cancel</Button>
        <Button tone="danger">Archive location</Button>
      </>
    ),
  },
};
/** Long content scrolls inside the dialog, and the buttons stay on the screen. */
export const LongContent: Story = {
  args: {
    title: "Remove Dina Roy",
    destructive: true,
    children: (
      <ul>
        {Array.from({ length: 80 }, (_, index) => (
          <li key={index}>Visit SO-{index + 1}</li>
        ))}
      </ul>
    ),
    actions: (
      <>
        <Button>Cancel</Button>
        <Button tone="danger">Remove Dina Roy</Button>
      </>
    ),
  },
  play: async () => {
    const cancel = screen.getByRole("button", { name: "Cancel" }).getBoundingClientRect();
    await expect(cancel.bottom).toBeLessThanOrEqual(window.innerHeight);
    await expect(cancel.top).toBeGreaterThanOrEqual(0);
  },
};
