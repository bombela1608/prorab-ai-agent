import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen } from "storybook/test";
import { DetailsPanel } from "./details-panel";

const meta = {
  component: DetailsPanel,
  args: {
    children: (
      <section aria-labelledby="contacts">
        <h2 id="contacts" className="mb-2 text-lg font-semibold">
          Contacts
        </h2>
        <p>(415) 555-0133</p>
      </section>
    ),
  },
} satisfies Meta<typeof DetailsPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A landmark with a name: screen readers list it as "Details". */
export const Default: Story = {
  play: async () => {
    await expect(screen.getByRole("complementary", { name: "Details" })).toBeVisible();
  },
};
