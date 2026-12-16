import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Button } from "./button";
import { Drawer } from "./drawer";

const meta = {
  component: Drawer,
  args: { open: true, onClose: () => undefined, title: "Edit Dina Roy", children: <p>Content of the panel.</p> },
} satisfies Meta<typeof Drawer>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    footer: (
      <>
        <Button>Cancel</Button>
        <Button tone="primary">Save</Button>
      </>
    ),
  },
};
/** Closing asks first. */
export const UnsavedChanges: Story = { args: { dirty: true } };
