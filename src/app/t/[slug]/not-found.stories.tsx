import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import CompanyNotFound from "./not-found";

// The page of an unknown address inside a company (#258): it stays in the frame with the menu and leads back.

const meta = { component: CompanyNotFound, parameters: { nextjs: { navigation: { pathname: "/t/alpha/dashboard", segments: [["slug", "alpha"]] } } } } satisfies Meta<typeof CompanyNotFound>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "Back to the dashboard" })).toHaveAttribute("href", "/t/alpha");
    await expect(canvas.getByRole("link", { name: "Your companies" })).toHaveAttribute("href", "/account/companies");
  },
};
