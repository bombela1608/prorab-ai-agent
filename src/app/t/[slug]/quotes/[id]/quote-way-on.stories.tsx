import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { QuoteWayOn } from "./quote-way-on";

const ORDER = { id: "0196f000-0000-7000-8000-0000000000a1", number: "SO-14", status: "REQUESTED" as const };
const LINK = "https://bright.prorabagent.com/q/0196f000-0000-7000-8000-0000000000b2.c2lnbmVkLWxpbmstb2YtYS1xdW90ZS13aXRoLWEtbG9uZy10b2tlbg";

const meta: Meta<typeof QuoteWayOn> = {
  component: QuoteWayOn,
  args: { slug: "bright", quote: { status: "SENT", order: null, lead: null, publicUrl: LINK }, onCopy: fn() },
};
export default meta;
type Story = StoryObj<typeof QuoteWayOn>;

/** A sent quote: its link, to copy into a message of one's own. */
export const SentLink: Story = {
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.getByRole("textbox", { name: "Link for the customer" })).toHaveValue(LINK);
    await userEvent.click(canvas.getByRole("button", { name: "Copy link" }));
    await expect(args.onCopy).toHaveBeenCalledWith(LINK);
  },
};

/** An accepted quote leads to its order; while the order waits for its visit, "Plan visit" opens planning there. */
export const AcceptedWaitsForVisit: Story = {
  args: { quote: { status: "ACCEPTED", order: ORDER, lead: null, publicUrl: LINK } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The customer accepted. Order SO-14 was made.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Plan visit" })).toHaveAttribute("href", `/t/bright/orders/${ORDER.id}?plan=visit`);
    await expect(canvas.getByRole("link", { name: "Open order SO-14" })).toHaveAttribute("href", `/t/bright/orders/${ORDER.id}`);
    // An answered quote has no link to copy.
    await expect(canvas.queryByRole("button", { name: "Copy link" })).toBeNull();
  },
};

/** Once the order is confirmed, the quote leads to it without "Plan visit". */
export const AcceptedOrderOnItsWay: Story = {
  args: { quote: { status: "ACCEPTED", order: { ...ORDER, status: "CONFIRMED" }, lead: null, publicUrl: LINK } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The order is on its way.")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "Plan visit" })).toBeNull();
  },
};

/** A quote that started from a lead links back to it. */
export const FromLead: Story = {
  args: { quote: { status: "SENT", order: null, lead: { id: "0196f000-0000-7000-8000-0000000000c3", contactName: "Rachel Cole" }, publicUrl: LINK } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Rachel Cole" })).toHaveAttribute("href", "/t/bright/leads/0196f000-0000-7000-8000-0000000000c3");
  },
};

export const FromLeadWithoutName: Story = {
  args: { quote: { status: "DRAFT", order: null, lead: { id: "0196f000-0000-7000-8000-0000000000c3", contactName: null }, publicUrl: null } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "without a name" })).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

/** On a phone the long link wraps in its field and the buttons stay on the page. */
export const Phone: Story = {
  args: { quote: { status: "SENT", order: null, lead: null, publicUrl: LINK } },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole("button", { name: "Copy link" })).toBeVisible();
    const root = canvasElement.ownerDocument.documentElement;
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  },
};
