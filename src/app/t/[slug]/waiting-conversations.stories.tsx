import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import type { InboxRow } from "./inbox/inbox-shared";
import { WaitingConversationsList } from "./waiting-conversations";

// "Waiting for you" of the first screen (PILOT-F7, #491) in its states, checked with axe by `npm run test:stories`.

const NOW = Date.parse("2026-12-19T18:00:00Z");
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();

const row = (id: string, fields: Partial<InboxRow>): InboxRow => ({
  id,
  version: 1,
  status: "HUMAN_QUEUED",
  allowedEvents: [],
  visitorName: null,
  visitorPhone: null,
  visitorEmail: null,
  waitingSince: null,
  lastMessageAt: ago(1),
  intent: null,
  summary: null,
  channel: { id: "c1", kind: "WEB" },
  customer: null,
  assignee: null,
  ...fields,
});

const nodes = [
  row("1", { visitorName: "Maria Lopez", waitingSince: ago(42), summary: "Asks if Saturday morning is free for the window cleaning" }),
  row("2", { customer: { id: "k1", displayName: "Ann Brooks" }, waitingSince: ago(12), intent: "Price of a deep clean" }),
  row("3", { visitorPhone: "+12065550187", waitingSince: ago(3) }),
];

const meta = {
  title: "Dashboard/Waiting for you",
  component: WaitingConversationsList,
  args: { slug: "alpha", list: { nodes, totalCount: 7 }, now: NOW },
} satisfies Meta<typeof WaitingConversationsList>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The longest waiting first, with the person, the first words and the wait; the badge counts the whole list. */
export const WithConversations: Story = {
  play: async ({ canvas }) => {
    const links = canvas.getAllByRole("link", { name: /waiting/ });
    await expect(links[0]).toHaveTextContent("Maria Lopez");
    await expect(links[0]).toHaveTextContent("waiting 42 min");
    await expect(links[0]).toHaveAttribute("href", "/t/alpha/inbox/1");
    await expect(links[1]).toHaveTextContent("Ann Brooks");
    await expect(canvas.getByText("7 waiting")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open inbox" })).toHaveAttribute("href", "/t/alpha/inbox");
  },
};

/** No one waits: a calm line, no button. */
export const Empty: Story = {
  args: { list: { nodes: [], totalCount: 0 } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No one is waiting.")).toBeVisible();
    await expect(canvas.queryAllByRole("button")).toHaveLength(0);
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { list: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Waiting for you could not be loaded.")).toBeVisible();
  },
};
