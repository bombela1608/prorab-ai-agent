import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import type { PaymentRowFragment, PaymentsQuery } from "@/generated/graphql/staff";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { ToastProvider } from "@/ui/toast";
import { PaymentsView } from "./payments-view";

// The list of payments (MVP-F9), with what Revenue of the first screen counts of each (PILOT-F7.D25): a partly refunded
// payment says how much went back. Checked with axe by `npm run test:stories`.

const usd = (amount: string) => ({ amount, currency: "USD" });
const payment = (id: string, change: Partial<PaymentRowFragment>): PaymentRowFragment => ({
  id,
  status: "SUCCEEDED",
  allowedEvents: [],
  method: "CARD",
  receivedOn: "2026-12-18",
  note: null,
  createdAt: "2026-12-18T17:00:00.000Z",
  customer: { id: `customer-${id}`, displayName: "Maria Perez" },
  amount: usd("12000"),
  refunded: usd("0"),
  unallocated: usd("0"),
  order: null,
  collectedBy: null,
  allocations: [],
  ...change,
});
const page = (nodes: PaymentRowFragment[]): PaymentsQuery => ({ tenant: { timeZone: "America/Los_Angeles" }, payments: { nodes, pageInfo: { hasNextPage: false, endCursor: null }, totalCount: nodes.length } });

function List({ initial, filtered }: { initial: PaymentsQuery; filtered: boolean }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: ["payment.read"] }}>
      <GraphQLProvider slug="alpha">
        <ToastProvider>
          <PaymentsView initial={initial} variables={{}} filtered={filtered} canTakeBack={false} />
        </ToastProvider>
      </GraphQLProvider>
    </ShellProvider>
  );
}

const meta = { component: List, args: { initial: page([payment("1", {}), payment("2", { status: "PARTIALLY_REFUNDED", amount: usd("10000"), refunded: usd("2500"), customer: { id: "c2", displayName: "Hill Cafe" } })]), filtered: false } } satisfies Meta<typeof List>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A partly refunded payment names the refunded part under its amount; a whole one does not. */
export const PartlyRefunded: Story = {
  play: async ({ canvas }) => {
    // A table on a wide screen and cards on the phone: one of the two shows it.
    await expect(canvas.getAllByText("$25.00 refunded").filter((element) => element.checkVisibility())).toHaveLength(1);
    await expect(canvas.queryAllByText(/\$0\.00 refunded/)).toHaveLength(0);
  },
};

/** The same on a phone, as cards. */
export const Phone: Story = { ...PartlyRefunded, globals: { viewport: { value: "phone" } } };

/** The list that Revenue opens, with no payment on its days. */
export const NothingReceived: Story = {
  args: { initial: page([]), filtered: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No payment was received on these days.")).toBeVisible();
  },
};
