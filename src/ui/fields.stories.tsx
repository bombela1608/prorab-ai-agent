import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { z } from "zod";
import { CheckboxField, RadioField, TextField, SelectField } from "./fields";
import { Form } from "./form";

const schema = z.object({ fullName: z.string(), email: z.string(), note: z.string(), role: z.string(), terms: z.boolean(), late: z.string() });
type Values = z.infer<typeof schema>;

function Fields({ readOnlyField, error }: { readOnlyField?: boolean; error?: boolean }) {
  return (
    <Form<Values>
      id="fields"
      schema={schema}
      defaultValues={{ fullName: error ? "" : "Dina Roy", email: "dina@alpha.example", note: "", role: "specialist", terms: false, late: "ask" }}
      submit={async () => (error ? { kind: "refused", errors: [{ code: "VALIDATION", reason: "required", message: "", field: ["input", "fullName"] }], current: null } : { kind: "ok", value: null })}
    >
      <TextField name="fullName" label="Full name" required />
      <TextField name="email" label="Email" type="email" hint="Invitations go to this address." readOnly={readOnlyField} />
      <TextField name="note" label="Note" multiline />
      <SelectField
        name="role"
        label="Role"
        required
        options={[
          { value: "owner", label: "Owner" },
          { value: "specialist", label: "Specialist" },
        ]}
      />
      <RadioField
        name="late"
        label="If a customer cancels late"
        options={[
          { value: "free", label: "Free", hint: "The order is cancelled, nothing is charged." },
          { value: "ask", label: "We decide each time" },
        ]}
      />
      <CheckboxField name="terms" plainLabel="Terms" label={<>I accept the <a href="/terms">terms</a></>} />
    </Form>
  );
}

const meta = { component: Fields } satisfies Meta<typeof Fields>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const ReadOnly: Story = { args: { readOnlyField: true } };
/** The answer of the server is shown at the field, and the focus goes there. */
export const ErrorAtField: Story = {
  args: { error: true },
  play: async ({ canvas }) => {
    canvas.getByRole("button", { name: "Save" }).click();
  },
};
