import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor } from "storybook/test";
import type { TryAnswer, TryMessage, TryResult, TrySend } from "./test-chat-parts";
import { TestChat } from "./test-chat";

// The test chat of /settings/assistant (PILOT-F3.6, #410) in its states, checked with axe by `npm run test:stories`.

const TIME_ZONE = "America/Los_Angeles";
const PRICE: TryAnswer = {
  body: "Hi! I am Mia. Drain cleaning costs $140.00. Please check the time below and confirm.",
  handoffReason: null,
  citations: [{ documentTitle: "Price list 2026" }],
  proposal: {
    services: ["Drain cleaning"],
    startsAt: "2026-12-22T18:00:00.000Z",
    timeZone: TIME_ZONE,
    address: null,
    price: { amount: "14000", currency: "USD" },
    missing: ["NAME", "PHONE"],
  },
};
const HANDOFF: TryAnswer = { body: "Hi! I do not know this yet. I will ask a person from the team.", handoffReason: "no_answer", citations: [], proposal: null };

/** Answers as aiAgentTry would, and keeps what it was sent, so a story can check the whole chat goes each time. */
function answering(answer: (messages: TryMessage[]) => TryResult): { send: TrySend; sent: TryMessage[][] } {
  const sent: TryMessage[][] = [];
  return {
    sent,
    send: async (messages) => {
      sent.push(messages);
      return answer(messages);
    },
  };
}

const byQuestion = answering((messages) => ({ ok: true, answer: /drain/i.test(messages.at(-1)!.body) ? PRICE : HANDOFF }));

const meta = { component: TestChat, args: { send: byQuestion.send, timeZone: TIME_ZONE } } satisfies Meta<typeof TestChat>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Before the first question: what to ask. */
export const Empty: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("heading", { name: "Test chat" })).toBeVisible();
    await expect(canvas.getByText(/^No messages yet/)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Start over" })).toBeNull();
  },
};

/** A price question gets the price and the card, with "Test" in place of the button; the next question sends the whole chat. */
export const PriceWithCard: Story = {
  play: async ({ canvas }) => {
    byQuestion.sent.length = 0;
    await userEvent.type(canvas.getByLabelText("Question of a customer"), "How much is drain cleaning?");
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    const card = await canvas.findByRole("region", { name: "Booking card" });
    await expect(card).toHaveTextContent("Drain cleaning");
    await expect(card).toHaveTextContent("$140.00");
    await expect(card).toHaveTextContent(/Dec 22(, 2026)?, 10:00/);
    await expect(card).toHaveTextContent("AI would still ask for: name and phone.");
    await expect(card).toHaveTextContent("Test");
    await expect(canvas.queryByRole("button", { name: /confirm/i })).toBeNull();
    await expect(canvas.getByText("Sources: Price list 2026")).toBeVisible();
    await expect(canvas.getByLabelText("Question of a customer")).toHaveValue("");

    await userEvent.type(canvas.getByLabelText("Question of a customer"), "Can you fix a submarine?{Enter}");
    await expect(await canvas.findByText("AI would hand this conversation to a person.")).toBeVisible();
    await expect(byQuestion.sent.at(-1)).toEqual([
      { fromCustomer: true, body: "How much is drain cleaning?" },
      { fromCustomer: false, body: PRICE.body },
      { fromCustomer: true, body: "Can you fix a submarine?" },
    ]);

    await userEvent.click(canvas.getByRole("button", { name: "Start over" }));
    await expect(canvas.getByText(/^No messages yet/)).toBeVisible();
  },
};

/** The same on a phone. */
export const Phone: Story = { ...PriceWithCard, globals: { viewport: { value: "phone" } } };

/** An answer that does not come keeps the question and says to try again. */
export const Failed: Story = {
  args: { send: async () => ({ ok: false }) },
  play: async ({ canvas }) => {
    await userEvent.type(canvas.getByLabelText("Question of a customer"), "Hello?");
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(canvas.getByText("The test chat did not answer. Try again.")).toBeVisible());
    await expect(canvas.getByText("Hello?")).toBeVisible();
  },
};
