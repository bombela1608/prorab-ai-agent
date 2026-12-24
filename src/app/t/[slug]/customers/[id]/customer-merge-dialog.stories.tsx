import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ComponentProps } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import type { Customer } from "../customer-form";
import { MergeDialog, type MergeOption } from "./customer-merge-dialog";

// The dialog of "Merge" on the customer page (PILOT-F7.5) in its states, checked with axe by `npm run test:stories`.

const customer = (id: string, displayName: string, contacts: [string, string][], balance: string, addresses = 1): Customer => ({
  __typename: "Customer",
  id,
  version: 1,
  kind: "PERSON",
  displayName,
  contacts: contacts.map(([kind, value], index) => ({ __typename: "CustomerContact", id: `${id}-c${index}`, name: null, kind: kind as "PHONE" | "EMAIL", value, isPrimary: index === 0 })),
  addresses: Array.from({ length: addresses }, (_, index) => ({
    __typename: "CustomerAddress",
    id: `${id}-a${index}`,
    label: null,
    address: { __typename: "Address", line1: `${12 + index} Pine St`, line2: null, city: "Los Angeles", region: "CA", postalCode: "90012", country: "US" },
    accessNotes: null,
  })),
  owner: null,
  balance: { __typename: "Money", amount: balance, currency: "USD" },
  lifetimeValue: { __typename: "Money", amount: "0", currency: "USD" },
}) as Customer;

const MARIA = customer("c1", "Maria Perez", [["PHONE", "+14155550100"], ["EMAIL", "maria@demo.example"]], "12000");
const MIA = customer("c2", "Mia Perez-Gonzalez of Silver Lake Apartments", [["PHONE", "+14155550100"], ["PHONE", "+14155550142"], ["EMAIL", "mia.perez.gonzalez.rentals@demo.example"]], "8000", 2);
type Props = ComponentProps<typeof MergeDialog>;
const option = (entry: Customer): MergeOption => ({ id: entry.id, label: entry.displayName, detail: null, customer: entry });
const search: Props["search"] = async () => [option(MIA)];
const ordersOf: Props["ordersOf"] = async () => 2;
const merged: Props["merge"] = async () => null;
/** The merges of the story Swapped, as source>target. */
const swappedMerges: string[] = [];

const meta = {
  component: MergeDialog,
  args: {
    current: MARIA,
    currentOrders: 3,
    search,
    ordersOf,
    merge: merged,
    onClose: () => undefined,
  },
} satisfies Meta<typeof MergeDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

const dialog = () => within(screen.getByRole("dialog", { name: "Merge two customers" }));
const pickMia = async () => {
  await userEvent.type(dialog().getByLabelText("Customer to merge with"), "Mia");
  await userEvent.click(await dialog().findByRole("option", { name: /Mia Perez-Gonzalez/ }));
};

/** Before the other customer is chosen, Merge cannot be pressed and says why. */
export const Empty: Story = {
  play: async () => {
    const merge = dialog().getByRole("button", { name: "Merge customers" });
    await expect(merge).toBeDisabled();
    await expect(merge).toHaveAccessibleDescription(/Search by name, phone or email\./);
    await expect(dialog().queryByRole("table")).toBeNull();
  },
};

/** Both side by side: the name of the one that stays wins, a known phone is already there, the rest moves. */
export const Compared: Story = {
  play: async () => {
    await pickMia();
    const table = within(await dialog().findByRole("table", { name: "What stays and what moves" }));
    await expect(table.getByRole("row", { name: /^Name/ })).toHaveTextContent("Maria Perez");
    await expect(table.getByRole("row", { name: /^Phone/ })).toHaveTextContent("already there");
    await expect(table.getByRole("row", { name: /^Phone/ })).toHaveTextContent("is added");
    await expect(table.getByRole("row", { name: /^Addresses/ })).toHaveTextContent("2 · move");
    await waitFor(() => expect(table.getByRole("row", { name: /^Orders/ })).toHaveTextContent("2 · move"));
    await expect(table.getByRole("row", { name: /^Balance/ })).toHaveTextContent("$80.00 · is added");
    await expect(dialog().getByText("This cannot be undone. The name Mia Perez-Gonzalez of Silver Lake Apartments is kept as a note.")).toBeVisible();
  },
};

/** Swap makes the other customer stay: its name wins, and the merge goes the other way. */
export const Swapped: Story = {
  args: {
    merge: async (source: Customer, target: Customer): Promise<string | null> => {
      swappedMerges.push(`${source.id}>${target.id}`);
      return null;
    },
  },
  play: async () => {
    swappedMerges.length = 0;
    await pickMia();
    await userEvent.click(dialog().getByRole("button", { name: "Swap" }));
    await expect(dialog().getByRole("row", { name: /^Name/ })).toHaveTextContent(/^NameMia Perez-Gonzalez of Silver Lake ApartmentsMaria Perez$/);
    await expect(dialog().getByText("This cannot be undone. The name Maria Perez is kept as a note.")).toBeVisible();
    await userEvent.click(dialog().getByRole("button", { name: "Merge customers" }));
    await waitFor(() => expect(swappedMerges).toEqual(["c1>c2"]));
  },
};

/** Without the right to read orders the row of orders is left out. */
export const WithoutOrders: Story = {
  args: { currentOrders: null, ordersOf: (async () => null) as Props["ordersOf"] },
  play: async () => {
    await pickMia();
    const table = within(await dialog().findByRole("table"));
    await expect(table.queryByRole("row", { name: /^Orders/ })).toBeNull();
  },
};

/** A refusal of the server shows in the dialog, which stays open. */
export const Refused: Story = {
  args: { merge: (async () => "One of the customers was merged already.") as Props["merge"] },
  play: async () => {
    await pickMia();
    await userEvent.click(dialog().getByRole("button", { name: "Merge customers" }));
    await expect(await dialog().findByRole("alert")).toHaveTextContent("One of the customers was merged already.");
  },
};

/** On a phone the three columns fit: long names and emails wrap instead of widening the dialog. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async () => {
    await pickMia();
    const box = screen.getByRole("dialog", { name: "Merge two customers" });
    const table = await within(box).findByRole("table");
    await expect(table.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
  },
};
