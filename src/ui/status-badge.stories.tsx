import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { StatusBadge } from "./status-badge";

const meta = { component: StatusBadge, args: { machine: "membership", state: "ACTIVE" } } satisfies Meta<typeof StatusBadge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NoLogin: Story = { args: { state: "NONE" } };
export const Invited: Story = { args: { state: "INVITED" } };
export const ActiveWithRole: Story = { args: { state: "ACTIVE", label: "Specialist" } };
export const Suspended: Story = { args: { state: "SUSPENDED" } };
export const Removed: Story = { args: { state: "REMOVED" } };
export const UnknownState: Story = { args: { machine: "order", state: "ON_HOLD" } };
