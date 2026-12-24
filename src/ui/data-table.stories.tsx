import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { Button } from "./button";
import { DataTable, type Column } from "./data-table";
import { EmptyState } from "./empty-state";
import { StatusBadge } from "./status-badge";

interface Row {
  id: string;
  name: string;
  position: string;
  login: string;
  since: string;
}

const rows: Row[] = [
  { id: "1", name: "Dina Roy", position: "Plumber", login: "ACTIVE", since: "2024" },
  { id: "2", name: "Ivan Petrov", position: "Courier", login: "NONE", since: "2025" },
  { id: "3", name: "Lee Chan", position: "Electrician", login: "INVITED", since: "2026" },
];

const columns: Column<Row>[] = [
  { key: "name", header: "Name", cell: (row) => row.name, primary: true },
  { key: "position", header: "Position", cell: (row) => row.position },
  { key: "login", header: "Login", cell: (row) => <StatusBadge machine="membership" state={row.login} label={row.login === "ACTIVE" ? "Specialist" : undefined} /> },
  { key: "since", header: "Since", cell: (row) => row.since, numeric: true },
];

function Demo(props: Partial<Parameters<typeof DataTable<Row>>[0]>) {
  return (
    <DataTable<Row>
      caption="Employees"
      columns={columns}
      rows={rows}
      empty={<EmptyState title="No employees yet" action={<Button tone="primary">Add employee</Button>} />}
      noResults={<EmptyState title="No employee matches" action={<Button>Clear filters</Button>} />}
      {...props}
    />
  );
}

const meta = { component: Demo } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Rows: Story = { args: { onOpen: () => undefined } };
export const MoreToLoad: Story = { args: { hasNextPage: true, onLoadMore: () => undefined } };
export const LoadingMore: Story = { args: { hasNextPage: true, onLoadMore: () => undefined, loadingMore: true } };
export const Loading: Story = { args: { rows: [], loading: true } };
export const Empty: Story = { args: { rows: [] } };
export const NoResults: Story = { args: { rows: [], filtersActive: true } };
export const Refreshing: Story = { args: { loading: true } };
export const LoadFailed: Story = { args: { error: { reference: "01960000-0000-7000-8000-000000000001", onRetry: () => undefined } } };
export const Phone: Story = { args: { onOpen: () => undefined }, globals: { viewport: { value: "phone" } } };

const linkColumns: Column<Row>[] = columns.map((column) =>
  column.key === "position" ? { ...column, cell: (row) => <a href={`#${row.id}`} className="text-link underline">{row.position}</a> } : column,
);

/** On a phone the 48 px tap box of the name stops where the details start: a link in the first details row gets its own tap. */
export const PhoneTapAreas: Story = {
  args: { onOpen: () => undefined, columns: linkColumns },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvas }) => {
    const cards = canvas.getByRole("list", { name: "Employees" });
    const name = cards.querySelector("button");
    const link = cards.querySelector("dd a");
    if (!name || !link) throw new Error("no card");
    const box = getComputedStyle(name, "::before");
    expect(Number.parseFloat(box.height)).toBeGreaterThanOrEqual(48);
    const n = name.getBoundingClientRect();
    expect(name.contains(document.elementFromPoint(n.left + 4, n.top - 12))).toBe(true);
    const l = link.getBoundingClientRect();
    for (const y of [l.top + 1, l.top + l.height / 2]) expect(link.contains(document.elementFromPoint(l.left + 4, y))).toBe(true);
  },
};
