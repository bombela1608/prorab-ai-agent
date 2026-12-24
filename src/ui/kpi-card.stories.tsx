import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Banknote, ClipboardList } from "lucide-react";
import { Sparkline } from "./charts/sparkline";
import { KpiCard } from "./kpi-card";

const meta = { component: KpiCard, args: { label: "Revenue", value: "$48,200.00", href: "#" } } satisfies Meta<typeof KpiCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Up: Story = {
  args: {
    trend: { direction: "up", text: "Up 12% against the days before" },
    chart: <Sparkline values={[310, 420, 380, 510, 470, 620, 590, 700]} label="Revenue of the last 8 weeks, from $3,100.00 to $7,000.00" />,
  },
};
export const Down: Story = { args: { label: "New leads", value: "9", trend: { direction: "down", text: "Down 25% against the days before" } } };
export const Same: Story = { args: { label: "New leads", value: "12", trend: { direction: "same", text: "No change against the days before" } } };
export const Count: Story = { args: { label: "Active orders", value: "31" } };
export const WithIcon: Story = {
  args: {
    icon: <Banknote size={18} />,
    trend: { direction: "up", text: "Up 12% against the days before" },
    chart: <Sparkline values={[310, 420, 380, 510, 470, 620, 590, 700]} label="Revenue of the last 8 weeks, from $3,100.00 to $7,000.00" />,
  },
};
export const CountWithIcon: Story = { args: { label: "Active orders", value: "31", icon: <ClipboardList size={18} /> } };
export const WithoutLink: Story = { args: { label: "Unpaid", value: "$6,300.00", detail: "$1,240.00 overdue", href: undefined } };
