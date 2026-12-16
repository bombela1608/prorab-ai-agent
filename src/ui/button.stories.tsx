import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Plus } from "lucide-react";
import { Button } from "./button";

const meta = { component: Button, args: { children: "Save employee" } } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = { args: { tone: "primary" } };
export const Secondary: Story = { args: { tone: "secondary" } };
export const Quiet: Story = { args: { tone: "quiet" } };
export const Danger: Story = { args: { tone: "danger", children: "Delete location" } };
export const WithIcon: Story = { args: { tone: "primary", icon: <Plus aria-hidden size={16} />, children: "Add employee" } };
export const Pending: Story = { args: { tone: "primary", pending: true, children: "Saving…" } };
export const DisabledWithReason: Story = { args: { tone: "primary", disabledReason: "The order is already confirmed.", children: "Confirm order" } };
export const Touch: Story = { args: { tone: "primary", touch: true, children: "Start visit" } };
