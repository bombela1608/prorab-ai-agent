import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { LineItemsEditor } from "./line-items-editor";

// #276: on a phone each line shows its fields, then its total and the remove button on one line. A line without a total
// yet shows nothing there, not a dash. The browser of the story tests is phone-wide (under the `sm` breakpoint).

const choices = [
  { id: "drain", name: "Drain cleaning", price: "14000" },
  { id: "camera", name: "Camera check", price: "9000" },
];

const meta = {
  component: LineItemsEditor,
  args: {
    label: "Services",
    lines: [
      { key: "a", itemId: "drain", quantity: "1", unitPrice: "", discount: "" },
      { key: "b", itemId: "", quantity: "1", unitPrice: "", discount: "" },
    ],
    choices,
    currency: "USD",
    totals: { a: "14000" },
    errors: {},
    onChange: fn(),
    newKey: () => "c",
  },
} satisfies Meta<typeof LineItemsEditor>;
export default meta;
type Story = StoryObj<typeof meta>;

const middle = (element: Element) => {
  const box = element.getBoundingClientRect();
  return box.top + box.height / 2;
};

/** The remove button sits on the line of the discount, and a line without a total shows no dash. */
export const Phone: Story = {
  play: async ({ canvas }) => {
    expect(canvas.queryByText("—")).toBeNull();
    expect(canvas.getByText("$140.00")).toBeVisible();
    for (const number of [1, 2]) {
      const discount = canvas.getAllByLabelText("Discount")[number - 1];
      const remove = canvas.getByRole("button", { name: `Remove service ${number}` });
      expect(Math.abs(middle(remove) - middle(discount))).toBeLessThan(discount.getBoundingClientRect().height / 2);
    }
  },
};
