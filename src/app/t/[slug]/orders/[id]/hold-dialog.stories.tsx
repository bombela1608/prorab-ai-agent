import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Client, Provider } from "urql";
import type { Order } from "../order-actions";
import { HoldDialog, ReworkDialog } from "./hold-dialog";

// Hold and rework of an order (PILOT-F8.6) in their states, checked with axe by `npm run test:stories`. Saving needs
// the API, so the e2e tests cover it (e2e/order-hold.spec.ts); this client answers nothing.

const client = new Client({ url: "/graphql", exchanges: [] });

const visit = (id: string, startsAt: string, name: string) => ({ id, version: 1, status: "SCHEDULED", kind: "ON_SITE", startsAt, endsAt: startsAt, holdExpiresAt: null, assignees: [{ id: `e${id}`, fullName: name }], followUpOf: null });
const order = (appointments: ReturnType<typeof visit>[]) =>
  ({ id: "o1", version: 1, number: "SO-21", status: "CONFIRMED", location: { id: "l1", name: "North", timeZone: "America/Los_Angeles" }, appointments }) as unknown as Order;

function Dialogs({ kind, visits }: { kind: "hold" | "rework"; visits: ReturnType<typeof visit>[] }) {
  return (
    <Provider value={client}>
      {kind === "hold" ? <HoldDialog order={order(visits)} onClose={fn()} onDone={fn()} /> : <ReworkDialog order={order(visits)} onClose={fn()} onDone={fn()} />}
    </Provider>
  );
}

const meta = { title: "Orders/Hold and rework", component: Dialogs, args: { kind: "hold", visits: [visit("1", "2026-12-22T17:00:00Z", "Dina Roy"), visit("2", "2026-12-23T17:00:00Z", "Lee Chan")] } } satisfies Meta<typeof Dialogs>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The visits that the hold cancels come first, with their time and people. */
export const HoldWithVisits: Story = {
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body).getByRole("dialog", { name: "Put order SO-21 on hold" });
    await expect(within(dialog).getByText("These visits are cancelled (2):")).toBeVisible();
    await expect(within(dialog).getByRole("combobox", { name: "Reason" })).toHaveValue("PARTS");
  },
};
export const HoldWithoutVisits: Story = { args: { visits: [] } };
/** Rework needs its reason. */
export const ReworkNeedsReason: Story = {
  args: { kind: "rework", visits: [] },
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body).getByRole("dialog", { name: "Open order SO-21 again" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Open again" }));
    await expect(await within(dialog).findByText("Fill this in.")).toBeVisible();
  },
};
