import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { z } from "zod";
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
