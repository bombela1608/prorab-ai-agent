import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useFieldArray, useFormContext } from "react-hook-form";
import { expect, userEvent } from "storybook/test";
import { z } from "zod";
import { Button } from "./button";
import type { Outcome } from "./data/outcome";
import { ShellProvider } from "./data/shell";
import { TextField } from "./fields";
import { Form } from "./form";

const schema = z.object({ fullName: z.string().trim().min(1, "Fill this in."), position: z.string() });
type Values = z.infer<typeof schema>;

function Demo({ answer, readOnly = false }: { answer: Outcome<unknown>; readOnly?: boolean }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: readOnly ? "READ_ONLY" : "ACTIVE", permissions: [] }}>
      <div className="max-w-md">
        <Form<Values>
          id="demo"
          schema={schema}
          defaultValues={{ fullName: "Dina Roy", position: "Plumber" }}
          version={3}
          submit={async () => answer}
          toValues={(current) => current as Values}
        >
          <TextField name="fullName" label="Full name" required />
          <TextField name="position" label="Position" />
        </Form>
      </div>
    </ShellProvider>
  );
}

const meta = { component: Demo, args: { answer: { kind: "ok", value: null } } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

const save = async ({ canvas }: { canvas: { getByRole: (role: string, options: { name: string }) => HTMLElement } }) => {
  canvas.getByRole("button", { name: "Save" }).click();
};

export const Default: Story = {};
export const Saving: Story = { args: { answer: new Promise<never>(() => undefined) as unknown as Outcome<unknown> }, play: save };
export const ConflictVersionOld: Story = {
  args: {
    answer: {
      kind: "refused",
      errors: [{ code: "CONFLICT", reason: "version_old", message: "Changed" }],
      current: { fullName: "Dina Roy", position: "Lead plumber", version: 4 },
    },
  },
  play: save,
};
export const GuardFailed: Story = {
  args: { answer: { kind: "refused", errors: [{ code: "GUARD_FAILED", reason: "last_location", message: "The last location must stay." }], current: null } },
  play: save,
};
export const NoConnection: Story = { args: { answer: { kind: "offline" } }, play: save };
export const Internal: Story = { args: { answer: { kind: "failed", code: "INTERNAL", message: "", requestId: "01960000-0000-7000-8000-000000000001" } }, play: save };
export const NotFound: Story = { args: { answer: { kind: "failed", code: "NOT_FOUND", message: "", requestId: null } }, play: save };
export const ReadOnlyCompany: Story = { args: { readOnly: true } };

const rowsSchema = z.object({ rows: z.array(z.object({ city: z.string().trim().min(1, "Fill this in.") })) });
type RowsValues = z.infer<typeof rowsSchema>;

function Rows() {
  const { control } = useFormContext<RowsValues>();
  const { fields, append } = useFieldArray({ control, name: "rows" });
  return (
    <>
      {fields.map((field, index) => (
        <TextField key={field.id} name={`rows.${index}.city`} label={`City ${index + 1}`} required />
      ))}
      <Button onClick={() => append({ city: "" })}>Add row</Button>
    </>
  );
}

/** After a save that failed, a row added to a list starts without errors: an untouched empty field is reported on save (#256). */
export const RowAddedAfterFailedSave: Story = {
  render: () => (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: [] }}>
      <div className="max-w-md">
        <Form<RowsValues> id="rows" schema={rowsSchema} defaultValues={{ rows: [{ city: "" }] }} submit={async () => ({ kind: "ok", value: null })}>
          <Rows />
        </Form>
      </div>
    </ShellProvider>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Fill this in.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Add row" }));
    await expect(canvas.getByLabelText(/City 2/)).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(canvas.getByLabelText(/City 2/)).not.toHaveAttribute("aria-invalid");
  },
};

/** A refusal that the page shows itself, such as a customer that is known already, gets no second message from the form (#256). */
export const RefusalShownByPage: Story = {
  render: () => (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: [] }}>
      <div className="max-w-md">
        <p role="status">Dina Roy has this email already.</p>
        <Form<Values>
          id="known"
          schema={schema}
          defaultValues={{ fullName: "Dina Roy", position: "" }}
          submit={async () => ({ kind: "refused", errors: [{ code: "CONFLICT", reason: "customer_known", message: "This phone or email belongs to another customer." }], current: null })}
          shownByPage={(errors) => errors.some((error) => error.reason === "customer_known")}
        >
          <TextField name="fullName" label="Full name" required />
        </Form>
      </div>
    </ShellProvider>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(canvas.queryByText("This phone or email belongs to another customer.")).toBeNull();
  },
};
