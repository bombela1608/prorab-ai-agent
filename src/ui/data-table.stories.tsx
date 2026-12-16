import type { Meta, StoryObj } from "@storybook/nextjs-vite";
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
