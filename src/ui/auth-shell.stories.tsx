import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { AuthShell } from "./auth-shell";
import { Button } from "./button";

const meta = {
  component: AuthShell,
  parameters: { layout: "fullscreen" },
  args: { title: "Sign in", children: <Button tone="primary" className="w-full">Sign in</Button> },
} satisfies Meta<typeof AuthShell>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithStep: Story = { args: { title: "Create your company", step: "Step 2 of 2" } };
