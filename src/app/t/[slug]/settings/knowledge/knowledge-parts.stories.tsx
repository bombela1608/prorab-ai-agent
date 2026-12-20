import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent } from "storybook/test";
import { DataTable } from "@/ui/data-table";
import { KnowledgeStatus, KnowledgeUpload, TryQuestion, type Citation } from "./knowledge-parts";
import { audienceLabel, type KnowledgeRow } from "./knowledge-shared";

// The parts of the knowledge page (PILOT-F3) in their states, checked with axe by `npm run test:stories`.

const row = (id: string, title: string, audience: KnowledgeRow["audience"], status: NonNullable<KnowledgeRow["current"]>["status"], error: string | null = null): KnowledgeRow => ({
  id,
  version: 1,
  title,
  audience,
  current: { id: `${id}-v`, status, error, chunkCount: 14, updatedAt: "2026-12-19T10:00:00.000Z", file: { id: `${id}-f`, name: `${title.toLowerCase().replaceAll(" ", "-")}.pdf` } },
});

const ROWS = [
  row("1", "Price list 2026", "CUSTOMER", "PUBLISHED"),
  row("2", "Warranty policy", "CUSTOMER", "PROCESSING"),
  row("3", "Staff handbook", "STAFF", "PUBLISHED"),
  row("4", "Old manual", "CUSTOMER", "FAILED", "no_text"),
  row("5", "Price list 2025", "CUSTOMER", "ARCHIVED"),
];

const CITATIONS: Citation[] = [
  { documentTitle: "Price list 2026", excerpt: "Service hours: Monday to Saturday, 8:00 to 18:00. We do not work on Sundays.", score: 0.91 },
  { documentTitle: "Warranty policy", excerpt: "A warranty visit is free if the same part fails again.", score: 0.64 },
];

const meta: Meta = { title: "Knowledge" };
export default meta;

export const Upload: StoryObj = {
  render: () => <KnowledgeUpload upload={async () => ({ ok: true })} />,
  play: async ({ canvas }) => {
    // The file picker appears only after the audience is chosen.
    await expect(canvas.queryByText("Upload a document for staff only")).toBeNull();
    await userEvent.click(canvas.getByLabelText(/Staff only/));
    await expect(await canvas.findByText("Upload a document for staff only")).toBeVisible();
  },
};

export const Documents: StoryObj = {
  render: () => (
    <DataTable
      caption="Documents"
      columns={[
        { key: "title", header: "Document", primary: true, cell: (entry: KnowledgeRow) => entry.title },
        { key: "audience", header: "Audience", cell: (entry: KnowledgeRow) => audienceLabel(entry.audience) },
        { key: "status", header: "Status", cell: (entry: KnowledgeRow) => <KnowledgeStatus row={entry} /> },
      ]}
      rows={ROWS}
      empty={null}
    />
  ),
};

export const DocumentsOnPhone: StoryObj = { ...Documents, globals: { viewport: { value: "phone" } } };

export const TryAQuestion: StoryObj = {
  render: () => <TryQuestion ask={async (_query, audience) => (audience === "CUSTOMER" ? CITATIONS : [])} />,
  play: async ({ canvas }) => {
    await userEvent.type(canvas.getByLabelText("Question"), "Do you work on Sundays?");
    await userEvent.click(canvas.getByRole("button", { name: "Find passages" }));
    await expect(await canvas.findByText("Match 91%")).toBeVisible();
  },
};

export const NothingFound: StoryObj = {
  render: () => <TryQuestion ask={async () => []} />,
  play: async ({ canvas }) => {
    await userEvent.type(canvas.getByLabelText("Question"), "Do you sell cars?");
    await userEvent.click(canvas.getByRole("button", { name: "Find passages" }));
    await expect(await canvas.findByText(/No passage answers this question/)).toBeVisible();
  },
};
