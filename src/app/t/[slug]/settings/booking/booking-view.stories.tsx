import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { Client, Provider } from "urql";
import { BookingView } from "./booking-view";

// The booking rules (PILOT-F8.6) in their states, checked with axe by `npm run test:stories`. Saving needs the API, so
// the e2e tests cover it (e2e/booking.spec.ts); this client answers nothing.

const client = new Client({ url: "/graphql", exchanges: [] });

function Booking(props: Parameters<typeof BookingView>[0]) {
  return (
    <Provider value={client}>
      <BookingView {...props} />
    </Provider>
  );
}

const meta = { title: "Settings/Booking rules", component: Booking, args: { rule: { freeHours: 24, late: "ask", fee: 0 }, currency: "USD" } } satisfies Meta<typeof Booking>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The start rule: the office decides each time. */
export const StartRule: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: /^We decide each time/ })).toBeChecked();
    await expect(canvas.getByText("You can cancel at no cost until June 11, 10:00. After that, please ask us.")).toBeVisible();
  },
};

/** The example follows what is typed. */
export const WithFee: Story = {
  args: { rule: { freeHours: 48, late: "fee", fee: 5000 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("You can cancel at no cost until June 10, 10:00. After that, a late cancellation fee of $50.00 is charged.")).toBeVisible();
    await userEvent.clear(canvas.getByRole("textbox", { name: /^Fee/ }));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Enter a fee above zero, or choose another rule.")).toBeVisible();
  },
};

/** On a small phone the fields stack. */
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
