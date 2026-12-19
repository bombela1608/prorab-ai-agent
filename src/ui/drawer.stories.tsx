import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState, type ComponentProps } from "react";
import { expect, screen, userEvent, waitFor } from "storybook/test";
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

/** The first field that can take the focus gets it: hidden and disabled fields are passed over. */
export const FocusFirstField: Story = {
  args: {
    children: (
      <form className="flex flex-col gap-2">
        <input type="hidden" name="id" value="1" />
        <input aria-label="Hidden code" className="hidden" />
        <input aria-label="Company" disabled />
        <input aria-label="Full name" />
      </form>
    ),
  },
  play: async () => {
    await waitFor(() => expect(screen.getByLabelText("Full name")).toHaveFocus());
  },
};

function Opened(args: ComponentProps<typeof Drawer>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open panel</Button>
      <Drawer {...args} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Closing gives the focus back to the button that opened the drawer. */
export const ReturnsFocus: Story = {
  args: { open: false },
  render: (args) => <Opened {...args} />,
  play: async ({ canvas }) => {
    const opener = canvas.getByRole("button", { name: "Open panel" });
    await userEvent.click(opener);
    await waitFor(() => expect(opener).not.toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  },
};
