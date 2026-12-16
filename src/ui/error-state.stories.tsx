import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ErrorState } from "./error-state";

const meta = { component: ErrorState } satisfies Meta<typeof ErrorState>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithReference: Story = { args: { reference: "01960000-0000-7000-8000-000000000001", onRetry: () => undefined } };
export const WithoutRetry: Story = { args: { reference: null } };
