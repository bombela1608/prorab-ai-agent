import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Steps } from "./steps";

const meta = {
  component: Steps,
  args: {
    label: "Get started",
    steps: [
      { key: "location", label: "Address and opening hours", state: "done", href: "#location" },
      { key: "services", label: "Services and prices", state: "done", href: "#services" },
      { key: "tax", label: "Tax", state: "current", href: "#tax" },
      { key: "team", label: "Team", state: "next", href: "#team" },
    ],
  },
} satisfies Meta<typeof Steps>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Failed: Story = {
  args: {
    steps: [
      { key: "one", label: "Import customers", state: "done" },
      { key: "two", label: "Check duplicates", state: "failed" },
      { key: "three", label: "Finish", state: "next" },
    ],
  },
};
