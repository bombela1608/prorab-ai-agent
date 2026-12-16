import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Users } from "lucide-react";
import { Button } from "./button";
import { EmptyState } from "./empty-state";

const meta = { component: EmptyState, args: { title: "No employees yet" } } satisfies Meta<typeof EmptyState>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FirstUse: Story = {
  args: {
    icon: <Users size={32} />,
    description: "Add the people who do the work. People without a login can still be planned for work.",
    action: <Button tone="primary">Add employee</Button>,
  },
};
export const NoResults: Story = { args: { title: "No employee matches", description: "1 active", action: <Button>Clear filters</Button> } };
