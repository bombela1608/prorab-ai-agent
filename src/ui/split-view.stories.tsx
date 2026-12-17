import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SplitView } from "./split-view";

const meta = {
  component: SplitView,
  args: {
    list: (
      <ul className="flex flex-col gap-1">
        <li className="rounded-control border border-brand bg-brand-soft px-3 py-2">North</li>
        <li className="px-3 py-2">South</li>
      </ul>
    ),
    detail: <div className="rounded-card border border-border p-4">North · Los Angeles</div>,
    selected: true,
  },
} satisfies Meta<typeof SplitView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const NothingSelected: Story = { args: { selected: false, detail: <p>Choose a location to see its details.</p> } };
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
