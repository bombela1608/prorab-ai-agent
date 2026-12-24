import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { PortalShell } from "./portal-shell";

const company = { displayName: "Bright Home Services", logoUrl: null, primaryColor: null, phone: "+12065550142" };

const meta = {
  component: PortalShell,
  args: { company, children: <p className="text-base">Your quote is below.</p> },
} satisfies Meta<typeof PortalShell>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Without a saved look: the brand color of ProRab. */
export const SignedOut: Story = {};
/** A dark main color keeps white text. */
export const DarkColor: Story = { args: { company: { ...company, primaryColor: "#1F3A93" } } };
/** A light main color gets dark text, because white would not stand out enough. */
export const LightColor: Story = { args: { company: { ...company, primaryColor: "#F5C542" } } };
/** Without a phone the bottom line is left out. */
export const WithoutPhone: Story = { args: { company: { ...company, phone: null } } };
