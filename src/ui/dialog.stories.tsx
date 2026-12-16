import type { Meta, StoryObj } from "@storybook/nextjs-vite";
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
