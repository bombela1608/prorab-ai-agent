import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Plus } from "lucide-react";
import { Button } from "./button";
import { PageHeader } from "./page-header";
import { StatusBadge } from "./status-badge";

const meta = { component: PageHeader, args: { title: "Employees" } } satisfies Meta<typeof PageHeader>;
export default meta;
type Story = StoryObj<typeof meta>;

export const TitleOnly: Story = {};
export const WithAction: Story = { args: { actions: <Button tone="primary" icon={<Plus aria-hidden size={16} />}>Add employee</Button> } };
export const WithStatusAndMore: Story = {
  args: {
    title: "Lee Chan",
    status: <StatusBadge machine="membership" state="INVITED" />,
    actions: <Button tone="primary">Send invitation again</Button>,
    more: [
      { label: "Withdraw invitation", onSelect: () => undefined },
      { label: "Remove member", onSelect: () => undefined, disabledReason: "The invitation is not accepted yet." },
    ],
    description: "Electrician since 2026",
  },
};
