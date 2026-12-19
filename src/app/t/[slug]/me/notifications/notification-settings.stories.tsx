import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent } from "storybook/test";
import type { Outcome } from "@/ui/data/outcome";
import { ToastProvider } from "@/ui/toast";
import { NotificationSettings, type Preference } from "./notification-settings";

// The page of notification settings (PILOT-F9) in its states, checked with axe by `npm run test:stories`.

const preferences: Preference[] = [
  { topic: "conversation_waiting", channels: ["IN_APP", "EMAIL"] },
  { topic: "online_booking", channels: ["IN_APP"] },
  { topic: "lead_new", channels: ["IN_APP"] },
  { topic: "approval_needed", channels: ["IN_APP", "EMAIL"] },
];

function Demo({ initial, answer }: { initial: Preference[]; answer: Outcome<unknown> }) {
  return (
    <ToastProvider>
      <NotificationSettings initial={initial} save={async () => answer} />
    </ToastProvider>
  );
}

const meta = { title: "Notification settings", component: Demo, args: { initial: preferences, answer: { kind: "ok", value: null } } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Topics: Story = {};

/** A switch saves at once. */
export const Saved: Story = {
  play: async ({ canvas }) => {
    const email = canvas.getByRole("switch", { name: "A new lead comes from the chat: Email" });
    await userEvent.click(email);
    await expect(email).toBeChecked();
    await expect(await screen.findByText("Saved.")).toBeVisible();
  },
};

/** A refused save puts the switch back and says why. */
export const Refused: Story = {
  args: { answer: { kind: "refused", errors: [{ code: "VALIDATION", reason: null, message: "Staff get notices on the page and by email only.", field: ["channels"] }], current: null } },
  play: async ({ canvas }) => {
    const email = canvas.getByRole("switch", { name: "A new lead comes from the chat: Email" });
    await userEvent.click(email);
    await expect(await screen.findByText("Staff get notices on the page and by email only.")).toBeVisible();
    await expect(email).not.toBeChecked();
  },
};

/** A role without topics, such as one that answers no customers and manages nothing. */
export const NoTopics: Story = { args: { initial: [] } };

export const Phone: Story = { globals: { viewport: { value: "phone" } } };
