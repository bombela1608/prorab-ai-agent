import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen, userEvent } from "storybook/test";
import { NotificationBell, type BellItem } from "./notification-bell";

// The bell of the top bar (PILOT-F9) in its states, checked with axe by `npm run test:stories`.

const items: BellItem[] = [
  { id: "1", title: "Maria Perez waits for an answer", meta: "Conversation · 2 min", unread: true },
  { id: "2", title: "The customer answered quote Q-208", meta: "Quote · 3 h", unread: true },
  { id: "3", title: "Payment PAY-31 needs attention", meta: "Payment · 5 h", unread: true },
  { id: "4", title: "New task: Give back $50.00", meta: "1 d", unread: false },
];

const meta = {
  component: NotificationBell,
  parameters: { layout: "centered" },
  args: { unread: 3, items, hasMore: true, onLoadMore: fn(), onChoose: fn(), settingsHref: "/t/alpha/me/notifications", defaultOpen: true },
} satisfies Meta<typeof NotificationBell>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = { args: { defaultOpen: false } };
export const NothingUnread: Story = { args: { unread: 0, defaultOpen: false } };
export const ManyUnread: Story = { args: { unread: 100, unreadMore: true, defaultOpen: false } };
export const List: Story = {};
export const Loading: Story = { args: { items: null } };
export const Empty: Story = { args: { unread: 0, items: [], hasMore: false } };
export const Failed: Story = { args: { failed: true, onRetry: fn() } };

/** With the keyboard: the first notice is opened with Enter. */
export const Keyboard: Story = {
  args: { defaultOpen: false },
  play: async ({ args, canvas }) => {
    const bell = canvas.getByRole("button", { name: "Notifications, 3 unread" });
    bell.focus();
    await userEvent.keyboard("{Enter}");
    // Opening with the keyboard puts the focus on the first notice.
    await expect(await screen.findByRole("menuitem", { name: /Maria Perez/ })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onChoose).toHaveBeenCalledWith(items[0]);
  },
};

export const Phone: Story = { globals: { viewport: { value: "phone" } } };
