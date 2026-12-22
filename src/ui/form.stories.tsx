import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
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

function Demo({ answer, readOnly = false, isDemo = false }: { answer: Outcome<unknown>; readOnly?: boolean; isDemo?: boolean }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: readOnly ? "READ_ONLY" : "ACTIVE", isDemo, permissions: [] }}>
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
/** In the demo the form can be filled in, so the visitor sees it; saving is disabled with the reason of the demo. */
export const InTheDemo: Story = {
  args: { isDemo: true, answer: { kind: "failed", code: "INTERNAL", message: "", requestId: null } },
  play: async ({ canvas }) => {
    const name = canvas.getByLabelText(/Full name/);
    await userEvent.clear(name);
    await userEvent.type(name, "Lee Chan{Enter}");
    await expect(name).toHaveValue("Lee Chan");
    await expect(canvas.getByRole("button", { name: "Save" })).toBeDisabled();
    await expect(canvas.getAllByText("Changes are switched off in the demo.").length).toBeGreaterThan(0);
    // Enter sent nothing: the answer of the submit would show an error.
    await expect(canvas.queryByText("Something went wrong on our side.")).toBeNull();
  },
};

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

// #172: the review of src/ui. Each story shows one finding fixed.
const shell = { slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: [] } as const;

function KeyReused() {
  const [keys, setKeys] = useState<string[]>([]);
  return (
    <ShellProvider value={shell}>
      <div className="max-w-md">
        <Form<Values>
          id="key-reused"
          schema={schema}
          defaultValues={{ fullName: "Dina Roy", position: "" }}
          submit={async (_values, attempt) => {
            setKeys((all) => [...all, attempt.key]);
            return { kind: "refused", errors: [{ code: "CONFLICT", reason: "key_reused", message: "m" }], current: null };
          }}
        >
          <TextField name="fullName" label="Full name" required />
        </Form>
        <p>{new Set(keys).size} keys for {keys.length} saves</p>
      </div>
    </ShellProvider>
  );
}

/** After `key_reused` the next save takes a new key, so it is not refused again until a reload. */
export const NewKeyAfterKeyReused: Story = {
  render: () => <KeyReused />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText(/An earlier save went through/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("2 keys for 2 saves")).toBeVisible();
  },
};

function NewerVersion() {
  const [version, setVersion] = useState(3);
  const [sent, setSent] = useState<number | null | undefined>(undefined);
  return (
    <ShellProvider value={shell}>
      <div className="max-w-md">
        <Button onClick={() => setVersion(4)}>Reload</Button>
        <Form<Values>
          id="newer-version"
          schema={schema}
          defaultValues={{ fullName: "Dina Roy", position: "" }}
          version={version}
          submit={async (_values, attempt) => {
            setSent(attempt.version);
            return { kind: "ok", value: null };
          }}
        >
          <TextField name="fullName" label="Full name" required />
        </Form>
        <p>Sent version {String(sent)}</p>
      </div>
    </ShellProvider>
  );
}

/** A form that stays open sends the newer version that the page gives it after a reload. */
export const NewerVersionAfterReload: Story = {
  render: () => <NewerVersion />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Reload" }));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Sent version 4")).toBeVisible();
  },
};

function RemovedField() {
  const [shown, setShown] = useState(true);
  return (
    <ShellProvider value={shell}>
      <div className="max-w-md">
        <Button onClick={() => setShown(false)}>Hide position</Button>
        <Form<Values>
          id="removed-field"
          schema={schema}
          defaultValues={{ fullName: "Dina Roy", position: "" }}
          submit={async () => ({
            kind: "refused",
            errors: [
              { code: "VALIDATION", reason: "required", message: "m", field: ["input", "fullName"] },
              { code: "VALIDATION", reason: "too_long", message: "m", field: ["input", "position"] },
            ],
            current: null,
          })}
        >
          <TextField name="fullName" label="Full name" required />
          {shown && <TextField name="position" label="Position" />}
        </Form>
      </div>
    </ShellProvider>
  );
}

/** An error of a field that is no longer on the form is shown as a text with the others, not lost. */
export const ErrorOfRemovedField: Story = {
  render: () => <RemovedField />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Hide position" }));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Check the marked fields.")).toBeVisible();
    await expect(await canvas.findByText("This is too long. Make it shorter.")).toBeVisible();
  },
};

const hiddenSchema = z.object({ fullName: z.string().trim().min(1, "Fill this in."), hours: z.object({ sun: z.array(z.string(), "A list is needed.") }) });

/** A value that the form checks but shows no input for, such as stored hours in an older shape (#378). */
function HiddenValue() {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: [] }}>
      <div className="max-w-md">
        <Form<z.infer<typeof hiddenSchema>>
          id="hidden-value"
          schema={hiddenSchema}
          defaultValues={{ fullName: "Dina Roy", hours: { sun: null as unknown as string[] } }}
          submit={async () => ({ kind: "ok", value: null })}
        >
          <TextField name="fullName" label="Full name" required />
        </Form>
      </div>
    </ShellProvider>
  );
}

/** Save does not stop without a word: the form says which value it cannot use. */
export const ErrorOfValueWithoutInput: Story = {
  render: () => <HiddenValue />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Some saved values cannot be used. Correct them, or tell support what this says:")).toBeVisible();
    await expect(await canvas.findByText("A list is needed.")).toBeVisible();
  },
};

const emailSchema = z.object({ email: z.string().email("Enter an email like office@example.com.") });

/** A heading that shares the id of its form, as on Settings → Locations: the error stays at its field only. */
function HeadingWithFormId() {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: [] }}>
      <section aria-labelledby="same-id" className="max-w-md">
        <h2 id="same-id">Contact</h2>
        <Form<z.infer<typeof emailSchema>> id="same-id" schema={emailSchema} defaultValues={{ email: "office@" }} submit={async () => ({ kind: "ok", value: null })}>
          <TextField name="email" label="Email" />
        </Form>
      </section>
    </ShellProvider>
  );
}

/** An error of a field on the page is shown once, at the field, even when a heading carries the id of the form. */
export const ErrorBesideHeadingWithFormId: Story = {
  render: () => <HeadingWithFormId />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Enter an email like office@example.com.")).toBeVisible();
    await expect(canvas.queryByText(/Some saved values cannot be used/)).toBeNull();
  },
};
