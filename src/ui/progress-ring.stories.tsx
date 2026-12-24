import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { ProgressRing } from "./progress-ring";

const meta = { component: ProgressRing, args: { done: 2, total: 6 } } satisfies Meta<typeof ProgressRing>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** None, part and all done; the large ring of the start page. */
export const States: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <ProgressRing done={0} total={4} />
      <ProgressRing done={3} total={6} />
      <ProgressRing done={6} total={6} />
      <ProgressRing done={1} total={4} size="lg" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    // Decoration only: nothing of the rings reaches screen readers.
    for (const ring of canvasElement.querySelectorAll(":scope > div > span")) expect(ring.getAttribute("aria-hidden")).toBe("true");
  },
};
