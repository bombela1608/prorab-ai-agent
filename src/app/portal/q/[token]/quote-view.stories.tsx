import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { PortalShell } from "@/ui/portal-shell";
import type { PortalQuote } from "./load";
import { QuoteView } from "./quote-view";

// The page of a quote for its customer (PILOT-F4.5) in each status, checked with axe by `npm run test:stories`.

const COMPANY = { displayName: "Bright Home Services", logoUrl: null, primaryColor: "#0F766E", phone: "+12135550142", locale: "en-US", timeZone: "America/Los_Angeles" };
const usd = (amount: string) => ({ amount, currency: "USD" });
const OPEN: PortalQuote = {
  id: "q1",
  number: "Q-208",
  status: "SENT",
  validUntil: "2027-01-15",
  message: "Thank you for asking. The price includes parts and labor.",
  lines: [
    { description: "Drain cleaning, 2 visits", quantity: "2", unitPrice: usd("12000"), total: usd("22000") },
    { description: "Grease trap", quantity: "1", unitPrice: usd("29000"), total: usd("29000") },
  ],
  subtotal: usd("51000"),
  tax: usd("5100"),
  total: usd("56100"),
  pdfUrl: "data:application/pdf;base64,JVBERi0xLjcKJSVFT0YK",
  acceptedName: null,
  acceptedAt: null,
  replacedByToken: null,
};
const LIMITS = { name: 200, reason: 2000 };

const meta: Meta<typeof QuoteView> = {
  component: QuoteView,
  parameters: { layout: "fullscreen" },
  args: { company: COMPANY, quote: OPEN, token: "open.bright", refused: null, answerKey: "0196f000-0000-7000-8000-000000000001", limits: LIMITS },
  render: (args) => (
    <PortalShell company={COMPANY}>
      <QuoteView {...args} />
    </PortalShell>
  ),
};
export default meta;
type Story = StoryObj<typeof QuoteView>;

/** Open: the lines, the document, and the two answers. The meaning of the name stands right above Accept. */
export const Open: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("table", { name: "Lines of quote Q-208" })).toBeVisible();
    await expect(canvas.getByText("Valid until January 15, 2027.")).toBeVisible();
    const accept = within(canvas.getByRole("region", { name: "Accept the quote" }));
    await expect(accept.getByLabelText("Type your name to sign")).toHaveAccessibleDescription(
      "By typing your name and selecting Accept quote, you sign this quote. You agree to the work and the total of $561.00.",
    );
    await expect(canvas.getByRole("region", { name: "Accept the quote" }).querySelector("form")).toHaveAttribute("action", "/q/open.bright/accept");
    await expect(canvas.getByRole("region", { name: "Decline the quote" }).querySelector("form")).toHaveAttribute("action", "/q/open.bright/decline");
    await expect(canvas.getByRole("link", { name: "Download PDF" })).toBeVisible();
  },
};

/** An answer that the server refused shows its reason at its own form. */
export const RefusedName: Story = {
  args: { refused: { form: "accept", reason: "required" } },
  play: async ({ canvas }) => {
    await expect(within(canvas.getByRole("region", { name: "Accept the quote" })).getByText("Type your name to accept the quote.")).toBeVisible();
    await expect(within(canvas.getByRole("region", { name: "Decline the quote" })).queryByText("Type your name to accept the quote.")).toBeNull();
  },
};

/** A reason the page does not know reads as a general one. */
export const RefusedUnknown: Story = {
  args: { refused: { form: "decline", reason: "something_new" } },
  play: async ({ canvas }) => {
    await expect(within(canvas.getByRole("region", { name: "Decline the quote" })).getByText("The answer was not saved. Try again.")).toBeVisible();
  },
};

/** Accepted: who signed and when, what happens next, and the document. No forms. */
export const Accepted: Story = {
  args: { quote: { ...OPEN, status: "ACCEPTED", acceptedName: "Maria Perez", acceptedAt: "2026-12-14T18:30:00.000Z" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("You accepted this quote on December 14, 2026, signed by Maria Perez.")).toBeVisible();
    await expect(canvas.getByText(/^What happens next: Bright Home Services plans the visit/)).toBeVisible();
    await expect(canvas.queryByRole("region", { name: "Accept the quote" })).toBeNull();
    await expect(canvas.getByRole("link", { name: "Download PDF" })).toBeVisible();
  },
};

type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];

/** An end without an order shows the phone of the company with its text, in the page and not only in the footer. */
async function showsPhone(canvas: Canvas, text: string) {
  await expect(canvas.getByText(text)).toBeVisible();
  await expect(within(canvas.getByRole("main")).getByRole("link", { name: "Call (213) 555-0142" })).toHaveAttribute("href", "tel:+12135550142");
}

export const Declined: Story = {
  args: { quote: { ...OPEN, status: "DECLINED" } },
  play: async ({ canvas }) => {
    await showsPhone(canvas, "You declined this quote. If you change your mind, call Bright Home Services.");
  },
};
export const Expired: Story = {
  args: { quote: { ...OPEN, status: "EXPIRED", validUntil: "2026-12-01" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("This quote ended on December 1, 2026. For a new quote, call Bright Home Services.")).toBeVisible();
    await expect(canvas.queryByText(/^Valid until/)).toBeNull();
    await showsPhone(canvas, "This quote ended on December 1, 2026. For a new quote, call Bright Home Services.");
  },
};
export const Withdrawn: Story = {
  args: { quote: { ...OPEN, status: "WITHDRAWN" } },
  play: async ({ canvas }) => {
    await showsPhone(canvas, "Bright Home Services withdrew this quote. For questions, call them.");
  },
};
/** Without a phone the text alone says whom to call. */
export const WithdrawnWithoutPhone: Story = {
  args: { company: { ...COMPANY, phone: null }, quote: { ...OPEN, status: "WITHDRAWN" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Bright Home Services withdrew this quote. For questions, call them.")).toBeVisible();
    await expect(within(canvas.getByRole("main")).queryByRole("link", { name: /^Call / })).toBeNull();
  },
};
export const Replaced: Story = {
  args: { quote: { ...OPEN, status: "SUPERSEDED", replacedByToken: "newer.bright" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Open the newest version" })).toHaveAttribute("href", "/q/newer.bright");
  },
};
export const ReplacedPending: Story = { args: { quote: { ...OPEN, status: "SUPERSEDED" } } };

/** Before sending made the document, the page has no download. */
export const WithoutDocument: Story = {
  args: { quote: { ...OPEN, pdfUrl: null } },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("link", { name: "Download PDF" })).toBeNull();
  },
};

/** On a phone of 320 px a long line wraps; nothing scrolls sideways. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  args: {
    quote: {
      ...OPEN,
      lines: [{ description: "Tankless water heater, part number RINNAIRU199INRECIRCULATIONKIT2024", quantity: "1", unitPrice: usd("389000"), total: usd("389000") }, ...OPEN.lines],
    },
  },
  play: async ({ canvasElement }) => {
    const page = canvasElement.ownerDocument.documentElement;
    await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth);
  },
};
