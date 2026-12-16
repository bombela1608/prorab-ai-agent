import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ConfirmDialog } from "./confirm-dialog";

const meta = {
  component: ConfirmDialog,
  args: {
    open: true,
    onOpenChange: () => undefined,
    onConfirm: () => undefined,
    title: "Send invoice INV-104?",
    consequence: "The invoice is sent to maria@example.com and can no longer be changed.",
    confirmLabel: "Send invoice",
  },
} satisfies Meta<typeof ConfirmDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Pending: Story = { args: { pending: true } };
export const TypeToConfirm: Story = {
  args: { title: "Close the company?", consequence: "All data is deleted after 30 days.", confirmLabel: "Close company", destructive: true, typeToConfirm: "alpha" },
};
