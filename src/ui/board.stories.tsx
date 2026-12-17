import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Board, type BoardColumn } from "./board";

interface Card {
  id: string;
  name: string;
}

const card = (id: string, name: string): Card => ({ id, name });

const columns: BoardColumn<Card>[] = [
  { id: "new", title: "New", count: 2, items: [card("1", "Maria Perez"), card("2", "J. Stone")] },
  { id: "contacted", title: "Contacted", count: 1, items: [card("3", "Oak Dental")] },
  { id: "won", title: "Won", count: 0, items: [], refuse: () => "A lead is won by creating an order.", empty: <p className="text-sm text-text-muted">No leads here.</p> },
];

const meta = {
  component: Board<Card>,
  args: {
    label: "Leads by stage",
    columns,
    itemId: (item: Card) => item.id,
    renderItem: (item: Card) => <article className="rounded-card border border-border bg-surface p-3 font-medium">{item.name}</article>,
    onMove: () => {},
  },
} satisfies Meta<typeof Board<Card>>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const ReadOnly: Story = { args: { onMove: undefined } };
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
