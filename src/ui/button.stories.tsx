import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Plus } from "lucide-react";
import { expect, within } from "storybook/test";
import { userEvent } from "vitest/browser";
import { Button } from "./button";

const meta = { component: Button, args: { children: "Save employee" } } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = { args: { tone: "primary" } };
export const Secondary: Story = { args: { tone: "secondary" } };
export const Quiet: Story = { args: { tone: "quiet" } };
export const Danger: Story = { args: { tone: "danger", children: "Delete location" } };
/** A destructive action in a row or list, such as Remove: red text and border, filled only in its confirmation. */
export const DangerQuiet: Story = { args: { tone: "dangerQuiet", children: "Remove" } };
export const WithIcon: Story = { args: { tone: "primary", icon: <Plus aria-hidden size={16} />, children: "Add employee" } };
export const Pending: Story = { args: { tone: "primary", pending: true, children: "Saving…" } };
export const DisabledWithReason: Story = { args: { tone: "primary", disabledReason: "The order is already confirmed.", children: "Confirm order" } };
export const Touch: Story = { args: { tone: "primary", touch: true, children: "Start visit" } };

/** The look of the button before and after the pointer moves onto it, once its transition has ended. */
async function hoverLooks(canvasElement: HTMLElement) {
  const button = within(canvasElement).getByRole("button");
  const look = () => ({ background: getComputedStyle(button).backgroundColor, opacity: getComputedStyle(button).opacity });
  const before = look();
  await userEvent.hover(button);
  await new Promise((resolve) => setTimeout(resolve, TRANSITION_END_MS));
  return { before, after: look() };
}

/** Longer than the fastest motion of the buttons. */
const TRANSITION_END_MS = 400;

/** A disabled button does not change when the pointer is on it, so it does not look clickable (#258). */
const staysStill: Story["play"] = async ({ canvasElement }) => {
  const { before, after } = await hoverLooks(canvasElement);
  await expect(after).toEqual(before);
};

/** An enabled one does, which shows that the pointer really moved onto it. */
export const HoverSecondary: Story = {
  play: async ({ canvasElement }) => {
    const { before, after } = await hoverLooks(canvasElement);
    await expect(after).not.toEqual(before);
  },
};

export const DisabledSecondary: Story = { args: { disabledReason: "Every company keeps one owner.", children: "Change role" }, play: staysStill };
export const DisabledDanger: Story = { args: { tone: "danger", disabledReason: "Every company keeps one owner.", children: "Remove" }, play: staysStill };

/** The quiet danger shows its hover too: the red border and the soft red background. */
export const HoverDangerQuiet: Story = {
  args: { tone: "dangerQuiet", children: "Remove" },
  play: async ({ canvasElement }) => {
    const { before, after } = await hoverLooks(canvasElement);
    await expect(after).not.toEqual(before);
  },
};
export const DisabledDangerQuiet: Story = { args: { tone: "dangerQuiet", disabledReason: "Every company keeps one owner.", children: "Remove" }, play: staysStill };
