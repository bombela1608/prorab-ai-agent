import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ApprovalsBlock } from "./approvals-block";

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

const meta = {
  component: ApprovalsBlock,
  args: {
    slug: "alpha",
    allowed: true,
    total: 7,
    quotes: [
      { id: "q1", number: "Q-12", customer: "Maria Perez", total: usd(1_250_00), author: "Sam Specialist", discount: usd(150_00) },
      { id: "q2", number: "Q-14", customer: "Jane Stone", total: usd(480_00), author: "Sam Specialist", discount: null },
      { id: "q3", number: "Q-15", customer: "Rachel Cole", total: usd(12_400_00), author: "Olga Operations", discount: usd(900_00) },
    ],
  },
} satisfies Meta<typeof ApprovalsBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithData: Story = {};
export const Empty: Story = { args: { quotes: [], total: 0 } };
export const Loading: Story = { args: { state: "loading", quotes: [] } };
export const Failed: Story = { args: { state: "error", quotes: [] } };
