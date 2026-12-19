import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { NotesPanel } from "./notes-panel";

// The notes of a record in their states, checked with axe by `npm run test:stories`.

const notes = [{ id: "n1", body: "Gate code 4411.", createdAt: "2026-12-18T17:00:00.000Z", author: { name: "Dana Brooks" } }];

function Demo({ tenantStatus }: { tenantStatus: string }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus, permissions: ["note.manage", "lead.manage"] }}>
      <GraphQLProvider slug="alpha">
        <div className="max-w-md">
          <NotesPanel subject={{ type: "LEAD", id: "lead-1" }} notes={notes} timeZone="America/Los_Angeles" onAdded={() => undefined} />
        </div>
      </GraphQLProvider>
    </ShellProvider>
  );
}

const meta = { component: Demo, args: { tenantStatus: "ACTIVE" } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A read-only company shows the field disabled, with the reason, not hidden. See "Showing what is allowed" in docs/ui/README.md. */
export const ReadOnly: Story = {
  args: { tenantStatus: "READ_ONLY" },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText(/Note/)).toBeDisabled();
    await expect(canvas.getAllByText("This company is read-only, so nothing can be changed.").length).toBeGreaterThan(0);
  },
};
