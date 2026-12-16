import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Skeleton } from "./skeleton";

const meta = { component: Skeleton } satisfies Meta<typeof Skeleton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Text: Story = { args: { variant: "text" } };
export const Block: Story = { args: { variant: "block" } };
export const Table: Story = { args: { variant: "table", rows: 5 } };
export const Page: Story = { args: { variant: "page", rows: 8 } };
