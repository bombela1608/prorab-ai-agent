import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { expect, screen, userEvent, waitFor } from "storybook/test";
import { SearchDialog, type SearchAnswer, type SearchEntry } from "./search-dialog";

// The search of the top bar (PILOT-F9) in its states, checked with axe by `npm run test:stories`.

const found: SearchAnswer = {
  kind: "ok",
  groups: [
    { key: "CUSTOMER", title: "Customers", entries: [{ key: "CUSTOMER:c1", label: "Maria Perez", detail: "+1 415 555 0100", href: "/t/alpha/customers/c1" }] },
    { key: "SALES_ORDER", title: "Orders", entries: [{ key: "SALES_ORDER:o1", label: "SO-512", detail: "Maria Perez", href: "/t/alpha/orders/o1" }] },
    { key: "INVOICE", title: "Invoices", entries: [{ key: "INVOICE:i1", label: "INV-104", detail: "Maria Perez", href: "/t/alpha/invoices/i1" }] },
  ],
};

const pages: SearchEntry[] = [
  { key: "page:customers", label: "Customers", href: "/t/alpha/customers" },
  { key: "page:invoices", label: "Invoices", href: "/t/alpha/invoices" },
  { key: "page:orders", label: "Orders", href: "/t/alpha/orders" },
];

const recent: SearchEntry[] = [
  { key: "QUOTE:q1", label: "Q-208", detail: "Quote · Hill Cafe", href: "/t/alpha/quotes/q1" },
  { key: "CUSTOMER:c1", label: "Maria Perez", detail: "Customer · +1 415 555 0100", href: "/t/alpha/customers/c1" },
];

const answer = (value: SearchAnswer) => async () => value;

const meta = {
  component: SearchDialog,
  args: { find: answer(found), pages, recent, minChars: 2, defaultOpen: true },
} satisfies Meta<typeof SearchDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = { args: { defaultOpen: false } };

/** Before typing: the records last opened on this device. */
export const LastOpened: Story = {};

export const Results: Story = {
  args: { defaultText: "0100" },
  play: async () => {
    await expect(await screen.findByRole("option", { name: /^Maria Perez/ })).toBeVisible();
    await expect(screen.getByRole("group", { name: "Orders" })).toBeVisible();
  },
};

/** A page found by its name, with no records. */
export const Pages: Story = { args: { defaultText: "invo", find: answer({ kind: "ok", groups: [] }) } };

export const TooShort: Story = { args: { defaultText: "0" } };

export const Searching: Story = { args: { defaultText: "0100", find: () => new Promise<never>(() => undefined) } };

export const NothingFound: Story = {
  args: { defaultText: "zz", find: answer({ kind: "ok", groups: [] }) },
  play: async () => {
    await expect(await screen.findByText("Nothing found for “zz”")).toBeVisible();
  },
};

export const Failed: Story = {
  args: { defaultText: "0100", find: answer({ kind: "failed", reference: "req-7f3a" }) },
  play: async () => {
    await expect(await screen.findByText("The search did not work.")).toBeVisible();
  },
};

export const Offline: Story = { args: { defaultText: "0100", find: answer({ kind: "offline" }) } };

/** Opened with the keyboard alone: `Ctrl K`, typing, arrow down and Enter open the second record. */
export const Keyboard: Story = {
  args: { defaultOpen: false },
  play: async () => {
    await userEvent.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(input).toHaveFocus());
    await userEvent.type(input, "0100");
    await screen.findByRole("option", { name: /SO-512/ });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(getRouter().push).toHaveBeenCalledWith("/t/alpha/orders/o1");
  },
};

export const Phone: Story = { args: { defaultText: "0100" }, globals: { viewport: { value: "phone" } } };
