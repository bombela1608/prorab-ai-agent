import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { BrandPreview } from "./brand-parts";

// The preview of the brand page (PILOT-F4) for colors that take white text, colors that take dark text, and no color.
// Checked with axe by `npm run test:stories`, which also checks the contrast of the text on each color.

/** A 1 by 1 pixel PNG picture, standing in for a logo. */
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhwH/0VjyvQAAAABJRU5ErkJggg==";

const meta: Meta<typeof BrandPreview> = { title: "Brand/Preview", component: BrandPreview };
export default meta;
type Story = StoryObj<typeof BrandPreview>;

export const DarkColor: Story = {
  args: { displayName: "Bright Windows", logoSrc: LOGO, primaryColor: "#1F3A93" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Bright Windows").parentElement).toHaveAttribute("data-text", "light");
  },
};

export const LightColor: Story = {
  args: { displayName: "Sunny Gardens", logoSrc: null, primaryColor: "#FFD43B" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Sunny Gardens").parentElement).toHaveAttribute("data-text", "dark");
  },
};

export const NoColor: Story = { args: { displayName: "Alpha Plumbing", logoSrc: LOGO, primaryColor: null } };

export const NoName: Story = { args: { displayName: "  ", logoSrc: null, primaryColor: "#2F9E44" } };
