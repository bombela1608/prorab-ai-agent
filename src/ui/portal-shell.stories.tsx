import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { PortalShell } from "./portal-shell";

const meta = {
  component: PortalShell,
  parameters: { layout: "fullscreen" },
  args: { company: { displayName: "Bright Home Services", logoUrl: null, primaryColor: "#0F766E" }, children: <h1 className="text-2xl font-bold">Your quote</h1> },
} satisfies Meta<typeof PortalShell>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A dark main color: white text on the band. */
export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId("portal-band")).toHaveStyle({ color: "rgb(255, 255, 255)" });
  },
};

/** A light main color: the text on the band becomes dark, as white would not stand out (PILOT-F4, decided). */
export const LightColor: Story = {
  args: { company: { displayName: "Sunny Pools", logoUrl: null, primaryColor: "#FFE066" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId("portal-band")).not.toHaveStyle({ color: "rgb(255, 255, 255)" });
  },
};

/** No main color: the brand color of ProRab. */
export const WithoutColor: Story = { args: { company: { displayName: "Alpha Home Services LLC", logoUrl: null, primaryColor: null } } };
