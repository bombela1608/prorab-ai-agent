import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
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
/** A read-only board does not start a drag, also when something inside a card, such as a link, is dragged. */
export const ReadOnly: Story = {
  args: { onMove: undefined },
  play: async ({ canvas, canvasElement }) => {
    canvas.getByText("Maria Perez").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer() }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(canvasElement.querySelectorAll("[data-drop]")).toHaveLength(0);
  },
};
/** Two boards on one page name their columns with ids of their own. */
export const TwoBoards: Story = {
  render: (args) => (
    <>
      <Board {...args} />
      <Board {...args} label="Leads by stage, again" />
    </>
  ),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll("h2")).toHaveLength(6));
    const ids = [...canvasElement.querySelectorAll("h2")].map((heading) => heading.id);
    await expect(new Set(ids).size).toBe(ids.length);
  },
};
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
