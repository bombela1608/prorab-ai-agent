import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, waitFor } from "storybook/test";
import { Board, type BoardColumn } from "./board";
import { ShellProvider } from "./data/shell";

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
/** In the demo a card can be dragged, and every column says that nothing moves. Dropping it moves nothing. */
export const InTheDemo: Story = {
  args: { onMove: fn() },
  render: (args) => (
    <ShellProvider value={{ slug: "bright-home", memberId: "member-1", tenantStatus: "ACTIVE", isDemo: true, permissions: [] }}>
      <Board {...args} />
    </ShellProvider>
  ),
  play: async ({ canvas, args }) => {
    const dataTransfer = new DataTransfer();
    canvas.getByText("Maria Perez").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    const contacted = canvas.getByRole("group", { name: /Contacted/ });
    await waitFor(() => expect(contacted).toHaveAttribute("data-drop", "refused"));
    contacted.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
    await waitFor(() => expect(canvas.getByRole("status")).toHaveTextContent("Cannot go here: Changes are switched off in the demo."));
    contacted.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    await expect(args.onMove).not.toHaveBeenCalled();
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
