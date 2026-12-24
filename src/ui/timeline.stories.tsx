import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Timeline, type TimelineColumn, type TimelineRow } from "./timeline";

interface Row extends TimelineRow {
  bars: Record<string, string>;
}

const columns: TimelineColumn[] = ["Mon 9", "Tue 10", "Wed 11", "Thu 12", "Fri 13", "Sat 14", "Sun 15"].map((label) => ({ key: label, label }));

const rows: Row[] = [
  { id: "1", label: "Dina Roy", bars: { "Mon 9": "8–16", "Tue 10": "8–16", "Thu 12": "8–16", "Fri 13": "8–16", "Sat 14": "9–13" } },
  { id: "2", label: "Omar Aziz", bars: { "Mon 9": "12–20", "Tue 10": "12–20", "Wed 11": "12–20", "Thu 12": "Vacation", "Fri 13": "Vacation" } },
  { id: "3", label: "Lee Chan", bars: {}, span: <span className="text-text-muted">Opening hours</span> },
];

const meta = {
  component: Timeline<Row>,
  args: {
    caption: "Shifts of June 9–15",
    rowHeader: "Employee",
    columns,
    rows,
    cell: (row: Row, column: TimelineColumn) =>
      row.bars[column.key] ? <span className="inline-block rounded-control bg-brand-soft px-2 py-1 text-sm font-medium">{row.bars[column.key]}</span> : <span className="text-sm text-text-muted">Free</span>,
  },
} satisfies Meta<typeof Timeline<Row>>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Week: Story = {};
export const Empty: Story = { args: { rows: [] } };
export const OneRowWithoutBars: Story = { args: { rows: [rows[2]] } };
