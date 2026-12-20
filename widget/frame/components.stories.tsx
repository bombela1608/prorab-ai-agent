import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import type { WidgetMessage, WidgetProposal } from "./api";
import { ChatWindow } from "./chat-window";
import { Chat } from "./chat";
import { AiBadge, Composer, MessageList, PersonStep, ProposalCard } from "./components";
import { createMockTransport } from "./mock";
import "./frame.css";

// The chat widget of PILOT-F1 in its states, checked with axe by `npm run test:stories`. In Storybook the components
// run with React; the widget build gives them Preact.

const HOSTS = ["prorabagent.com"];
const MINUTE_MS = 60_000;
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * MINUTE_MS).toISOString();

const conversation: WidgetMessage[] = [
  { id: "1", author: "visitor", body: "My sink is blocked", state: "done", created_at: at(5) },
  { id: "2", author: "ai", body: "I can book a plumber. A visit starts from $140. Details: https://bright.prorabagent.com/services", state: "done", created_at: at(4) },
  { id: "3", author: "person", author_name: "Ben", body: "Hi, Ben here. Friday at 14:00 works.", state: "done", created_at: at(1) },
];

const proposal = (change: Partial<WidgetProposal> = {}): WidgetProposal => ({
  id: "p1",
  action: "book",
  state: "open",
  services: ["Drain cleaning"],
  starts_at: "2026-12-25T22:00:00.000Z",
  time_zone: "America/Los_Angeles",
  address: "12 Pine St, Apt 4",
  price: { amount: "14000", currency: "USD" },
  hold_expires_at: new Date(Date.now() + 9 * MINUTE_MS).toISOString(),
  missing: ["name", "phone"],
  ...change,
});

const meta: Meta = { title: "Chat widget" };
export default meta;

const ignore = async () => undefined;

export const Badge: StoryObj = { render: () => <AiBadge locale="en" /> };

export const Messages: StoryObj = { render: () => <MessageList messages={conversation} locale="en" hosts={HOSTS} writing={false} /> };

export const AnswerBeingWritten: StoryObj = {
  render: () => <MessageList messages={[{ ...conversation[0], sending: true }]} locale="en" hosts={HOSTS} writing />,
};

export const ComposerReady: StoryObj = {
  render: () => <Composer locale="en" onSend={() => undefined} failed={null} onRetry={() => undefined} onEdit={() => undefined} offline={false} limitText={null} />,
};

export const ComposerNotSentOffline: StoryObj = {
  render: () => <Composer locale="en" onSend={() => undefined} failed={{ body: "Is Friday possible?" }} onRetry={() => undefined} onEdit={() => undefined} offline limitText={null} />,
};

// #151 item 2: after "Try again" or Send with the same text, the field kept the text, and Send stored it twice.
export const ComposerRetryEmptiesField: StoryObj = {
  render: () => <Composer locale="en" onSend={() => undefined} failed={{ body: "Is Friday possible?" }} onRetry={() => undefined} onEdit={() => undefined} offline={false} limitText={null} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByLabelText("Message");
    // The failed text is in the field, as after the failure.
    await userEvent.type(field, "Is Friday possible?");
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await expect(field).toHaveValue("");
  },
};

export const ComposerAboveLimit: StoryObj = {
  render: () => <Composer locale="es" onSend={() => undefined} failed={null} onRetry={() => undefined} onEdit={() => undefined} offline={false} limitText="Puedes enviar el siguiente mensaje a las 10:42." />,
};

export const BookingCard: StoryObj = { render: () => <ProposalCard proposal={proposal()} locale="en" onConfirm={ignore} onOtherTimes={() => undefined} /> };

export const BookingCardExpired: StoryObj = { render: () => <ProposalCard proposal={proposal({ state: "expired" })} locale="en" onConfirm={ignore} onOtherTimes={() => undefined} /> };

export const Booked: StoryObj = {
  render: () => <ProposalCard proposal={proposal({ state: "booked", order_number: "SO-512", missing: [] })} locale="en" onConfirm={ignore} onOtherTimes={() => undefined} />,
};

export const PersonOfficeClosed: StoryObj = {
  render: () => <PersonStep person={{ is_open: false, opens_at: "2026-12-21T16:00:00.000Z", contact_needed: true }} companyName="Bright Home" locale="en" onSave={ignore} onSkip={() => undefined} />,
};

// #151 item 5: the contact was sent again on each click, and a failure showed nothing.
const failingSave = fn(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  throw new Error("offline");
});
export const PersonContactFails: StoryObj = {
  render: () => <PersonStep person={{ is_open: true, contact_needed: true }} companyName="Bright Home" locale="en" onSave={failingSave} onSkip={() => undefined} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("Phone or email"), "415 555 0100");
    const send = canvas.getByRole("button", { name: "Send" });
    await userEvent.click(send);
    await userEvent.click(send);
    await expect(await canvas.findByText(/could not be sent/i)).toBeVisible();
    await expect(failingSave).toHaveBeenCalledTimes(1);
  },
};

export const PersonOfficeOpenSpanish: StoryObj = {
  render: () => <PersonStep person={{ is_open: true, contact_needed: true }} companyName="Bright Home" locale="es" onSave={ignore} onSkip={() => undefined} />,
};

/** The whole chat with the mock answers: a message that names a day gets a booking card. */
export const WholeChat: StoryObj = {
  render: () => {
    const chat = new Chat({ publicKey: "wk_mock", locale: "en", transport: createMockTransport(), storage: null });
    void chat.start();
    return (
      <div style={{ height: 600, width: 380, border: "1px solid #d1d9e0" }}>
        <ChatWindow chat={chat} locale="en" hosts={HOSTS} onClose={() => undefined} />
      </div>
    );
  },
};
