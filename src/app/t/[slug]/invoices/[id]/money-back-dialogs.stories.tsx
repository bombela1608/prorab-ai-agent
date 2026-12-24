import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import type { Outcome } from "@/ui/data/outcome";
import { CreditNoteDialog, RefundDialog, WriteOffDialog } from "./money-back-dialogs";

// Refund, credit note and "Will not be paid" of an invoice (PILOT-F5, #388) in their states, checked with axe by
// `npm run test:stories`. The wireframes are docs/wireframes/refund.svg and credit-note.svg.

const ok = async (): Promise<Outcome<unknown>> => ({ kind: "ok", value: {} });
const payment = { id: "p1", version: 2, method: "CARD" as const, amount: { amount: "22000", currency: "USD" }, receivedOn: "2026-06-12" };
const invoice = { id: "i1", version: 4, number: "INV-104", total: { amount: "22000", currency: "USD" }, paid: { amount: "22000" }, balance: { amount: "0", currency: "USD" }, creditNotes: [] };

const meta = {
  title: "Invoices/Money back",
  component: RefundDialog,
  args: {
    payment,
    refundable: BigInt(22_000),
    invoice,
    customer: { name: "Maria Perez", credit: { amount: "0" } },
    save: fn(ok),
    onClose: fn(),
    onRefunded: fn(),
  },
} satisfies Meta<typeof RefundDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

const dialog = () => within(screen.getByRole("dialog"));
const typeInto = async (label: RegExp | string, text: string) => {
  const field = dialog().getByLabelText(label);
  await userEvent.clear(field);
  if (text) await userEvent.type(field, text);
};

/** A card refund of part of the payment: both answers show the balance afterwards, and the button names the amount. */
export const Refund: Story = {
  play: async ({ args }) => {
    await expect(await screen.findByText(/^Payment of \$220.00 by card on Jun\w* 12, 2026, for invoice INV-104. \$220.00 can be given back.$/)).toBeVisible();
    await typeInto("Amount", "80");
    await typeInto(/^Reason/, "Camera check was not done");
    await expect(dialog().getByText("A credit note of $80.00 is made. Balance afterwards: $0.00")).toBeVisible();
    await expect(dialog().getByText("Balance afterwards: $80.00")).toBeVisible();
    await expect(dialog().getByText("The money goes back to the card within 5 to 10 days. This cannot be undone.")).toBeVisible();
    await userEvent.click(dialog().getByRole("radio", { name: /^Yes/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Refund $80.00" }));
    await waitFor(() =>
      expect(args.save).toHaveBeenCalledWith(
        { id: "p1", amount: { amount: "8000", currency: "USD" }, reason: "Camera check was not done", creditNote: false, invoiceId: "i1", version: 2 },
        expect.any(String),
      ),
    );
  },
};

/** More than is left of the payment is refused before sending; a refund in cash is handed over by the company. */
export const TooMuch: Story = {
  args: { payment: { ...payment, method: "CASH" }, refundable: BigInt(5_000) },
  play: async ({ args }) => {
    await typeInto("Amount", "60");
    await typeInto(/^Reason/, "Late");
    await expect(dialog().getByText("Give the money back by cash yourself. The refund counts at once and cannot be undone.")).toBeVisible();
    await userEvent.click(dialog().getByRole("button", { name: "Refund $60.00" }));
    await expect(await dialog().findByText("At most $50.00.")).toBeVisible();
    await expect(args.save).not.toHaveBeenCalled();
  },
};

/** The credit of the customer is given back first: that part does not change the invoice. */
export const FromCredit: Story = {
  args: { customer: { name: "Maria Perez", credit: { amount: "3000" } } },
  play: async () => {
    await typeInto("Amount", "80");
    await expect(dialog().getByText("$30.00 of it is the credit of the customer, so it does not change the invoice.")).toBeVisible();
    await expect(dialog().getByText("A credit note of $50.00 is made. Balance afterwards: $0.00")).toBeVisible();
    await expect(dialog().getByText("Balance afterwards: $50.00")).toBeVisible();
  },
};

/** The API refuses: the payment was refunded in the meantime. */
export const NotRefundable: Story = {
  args: {
    save: fn(async (): Promise<Outcome<unknown>> => ({
      kind: "refused",
      errors: [{ code: "GUARD_FAILED", reason: "not_refundable", message: "Only money that came in can be given back.", field: null, details: null }],
      current: null,
    })),
  },
  play: async () => {
    await typeInto(/^Reason/, "Late");
    await userEvent.click(dialog().getByRole("button", { name: "Refund $220.00" }));
    await expect(await dialog().findByText("This payment cannot be refunded any more. Load the page again to see its state.")).toBeVisible();
  },
};

/** On a phone the dialog fills the screen and nothing is wider than it. */
export const RefundPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async () => {
    await typeInto("Amount", "80");
    const body = screen.getByRole("dialog");
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
  },
};

/** A credit note on a paid invoice: the money above the new total becomes credit of the customer. */
export const CreditNote: StoryObj<typeof CreditNoteDialog> = {
  render: (args) => <CreditNoteDialog {...args} />,
  args: { invoice, customer: { name: "Maria Perez" }, save: fn(ok), onClose: fn(), onIssued: fn() },
  play: async ({ args }) => {
    await typeInto(/^Amount, tax included/, "40");
    await typeInto(/^Reason/, "Came one hour late");
    const totals = within(dialog().getByLabelText("The invoice afterwards"));
    await expect(totals.getByText("−$40.00")).toBeVisible();
    await expect(totals.getByText("Credit of customer")).toBeVisible();
    await expect(dialog().getByText("The invoice is already paid. The $40.00 stay as credit of Maria Perez. You can use it on another invoice or refund it.")).toBeVisible();
    await userEvent.click(dialog().getByRole("button", { name: "Issue credit note" }));
    await waitFor(() => expect(args.save).toHaveBeenCalledWith({ invoiceId: "i1", amount: { amount: "4000", currency: "USD" }, reason: "Came one hour late" }, expect.any(String)));
  },
};

/** On an open invoice the credit note lowers the balance; earlier notes count against the most. */
export const CreditNoteOpen: StoryObj<typeof CreditNoteDialog> = {
  render: (args) => <CreditNoteDialog {...args} />,
  args: {
    invoice: { ...invoice, paid: { amount: "10000" }, creditNotes: [{ amount: { amount: "2000" } }] },
    customer: { name: "Maria Perez" },
    save: fn(ok),
    onClose: fn(),
  },
  play: async ({ args }) => {
    await expect(await dialog().findByText("At most $200.00.")).toBeVisible();
    await typeInto(/^Amount, tax included/, "40");
    await expect(dialog().getByText("Earlier credit notes")).toBeVisible();
    await expect(dialog().getByText("$60.00")).toBeVisible();
    await typeInto(/^Amount, tax included/, "250");
    await userEvent.click(dialog().getByRole("button", { name: "Issue credit note" }));
    await expect(await dialog().findAllByText("At most $200.00.")).toHaveLength(2);
    await expect(args.save).not.toHaveBeenCalled();
  },
};

export const CreditNotePhone: StoryObj<typeof CreditNoteDialog> = {
  ...CreditNote,
  globals: { viewport: { value: "phone" } },
  play: async () => {
    await typeInto(/^Amount, tax included/, "40");
    const body = screen.getByRole("dialog");
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
  },
};

/** "Will not be paid" asks first, names the balance, and needs a reason. */
export const WriteOff: StoryObj<typeof WriteOffDialog> = {
  render: (args) => <WriteOffDialog {...args} />,
  args: { invoice: { ...invoice, balance: { amount: "8000", currency: "USD" } }, save: fn(ok), onClose: fn(), onWrittenOff: fn() },
  play: async ({ args }) => {
    await expect(await screen.findByText("The invoice ends, and its balance of $80.00 no longer counts as unpaid. If the customer pays later, the invoice is marked paid.")).toBeVisible();
    await userEvent.click(dialog().getByRole("button", { name: "Will not be paid" }));
    await expect(await dialog().findByText("Fill this in.")).toBeVisible();
    await expect(args.save).not.toHaveBeenCalled();
    await typeInto(/^Reason/, "Moved away");
    await userEvent.click(dialog().getByRole("button", { name: "Will not be paid" }));
    await waitFor(() => expect(args.save).toHaveBeenCalledWith({ id: "i1", reason: "Moved away", version: 4 }, expect.any(String)));
  },
};
