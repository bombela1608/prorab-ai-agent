import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { KpiCard } from "./kpi-card";

const meta = { component: KpiCard, args: { label: "Revenue", value: "$48,200.00", href: "#" } } satisfies Meta<typeof KpiCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithChange: Story = { args: { change: "+12% against the period before" } };
export const Count: Story = { args: { label: "Active orders", value: "31" } };
export const WithoutLink: Story = { args: { label: "Unpaid", value: "$6,300.00", detail: "$1,240.00 overdue", href: undefined } };
