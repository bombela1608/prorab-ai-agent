import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { z } from "zod";
import { AddressField, MoneyField } from "./fields";
import { Form } from "./form";

const schema = z.object({
  price: z.string(),
  address: z.object({ line1: z.string(), line2: z.string(), city: z.string(), region: z.string(), postalCode: z.string(), country: z.string() }),
});
type Values = z.infer<typeof schema>;

function Fields({ error }: { error?: boolean }) {
  return (
    <Form<Values>
      id="money-address"
      schema={schema}
      defaultValues={{ price: "140.00", address: { line1: "12 Main St", line2: "", city: error ? "" : "Los Angeles", region: "CA", postalCode: "90012", country: "US" } }}
      submit={async () =>
        error
          ? { kind: "refused", errors: [{ code: "VALIDATION", reason: "required", message: "", field: ["input", "address", "city"] }], current: null }
          : { kind: "ok", value: null }
      }
    >
      <MoneyField name="price" label="Price" currency="USD" hint="Enter 0 for a free service." required />
      <AddressField name="address" label="Address" required />
    </Form>
  );
}

const meta = { component: Fields } satisfies Meta<typeof Fields>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** An error of the server inside the address shows at its field. */
export const ErrorInAddress: Story = {
  args: { error: true },
  play: async ({ canvas }) => {
    canvas.getByRole("button", { name: "Save" }).click();
  },
};
