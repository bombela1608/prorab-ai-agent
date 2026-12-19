import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { Tabs } from "./tabs";

// The narrowest place of Tabs: the list column of the inbox, about 290 px wide on a desktop.
const LIST_WIDTH = 290;

const items = [
  { key: "waiting", label: "Waiting", href: "#waiting", count: 0 },
  { key: "mine", label: "Mine", href: "#mine" },
  { key: "ai", label: "With AI", href: "#ai" },
  { key: "all", label: "All", href: "#all" },
];

const meta = {
  component: Tabs,
  args: { label: "Views of the inbox", items, value: "waiting" },
  decorators: [(Story) => <div style={{ width: LIST_WIDTH }}><Story /></div>],
} satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every view stays in sight and the row never scrolls: the views wrap onto a second line instead. */
export const Narrow: Story = {
  play: async ({ canvas }) => {
    const nav = canvas.getByRole("navigation");
    // No scroll box, so no scrollbar: the underline of each view sits on the border 1 px below the row.
    const style = getComputedStyle(nav);
    expect([style.overflowX, style.overflowY]).toEqual(["visible", "visible"]);
    for (const link of canvas.getAllByRole("link")) expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(nav.getBoundingClientRect().right);
  },
};

export const Wide: Story = { decorators: [(Story) => <div style={{ width: 800 }}><Story /></div>] };
