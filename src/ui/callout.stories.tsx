import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Button } from "./button";
import { Callout } from "./callout";

const meta = { component: Callout, args: { children: "The company has two locations." } } satisfies Meta<typeof Callout>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Info: Story = { args: { tone: "info", title: "Good to know" } };
export const Success: Story = { args: { tone: "success", title: "Saved" } };
export const Warning: Story = { args: { tone: "warning", title: "This company is read-only" } };
export const Danger: Story = { args: { tone: "danger", title: "This page could not be loaded.", action: <Button>Try again</Button> } };
