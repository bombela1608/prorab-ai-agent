import type { MessagePage, Transport, WidgetMessage, WidgetProposal } from "./api";

// The /widget paths with written answers (PILOT-F1), for Storybook and for `npm run dev` with MOCK_API=1. A message
// that names a day or a booking gets the card of a booking; every other message gets a short answer of AI.

/** How long the mock "writes" an answer, so the chat can show it. */
const ANSWER_DELAY_MS = 900;
/** How long the mock keeps a proposed time. */
const HOLD_MINUTES = 9;
const MINUTE_MS = 60_000;
const BOOKING_WORDS = /\b(book|friday|monday|tomorrow|today|visit|reservar|viernes|mañana)\b/i;

export function createMockTransport(options: { delayMs?: number } = {}): Transport {
  const delay = options.delayMs ?? ANSWER_DELAY_MS;
  const messages: WidgetMessage[] = [];
  const listeners = new Set<(id: string) => void>();
  let order = 0;

  const add = (message: Omit<WidgetMessage, "id" | "created_at" | "state"> & Partial<WidgetMessage>): WidgetMessage => {
    order += 1;
    const index = message.id ? messages.findIndex((existing) => existing.id === message.id) : -1;
    // A changed message keeps its place and time; a new one comes last.
    const stored: WidgetMessage = {
      state: "done",
      ...message,
      id: message.id ?? `mock-${order}`,
      created_at: index >= 0 ? messages[index].created_at : new Date(Date.now() + order).toISOString(),
    };
    if (index >= 0) messages[index] = stored;
    else messages.push(stored);
    for (const listener of listeners) listener(stored.id);
    return stored;
  };

  const proposal = (): WidgetProposal => ({
    id: "proposal-1",
    action: "book",
    state: "open",
    services: ["Drain cleaning"],
    starts_at: new Date(Date.now() + 2 * 24 * 60 * MINUTE_MS).toISOString(),
    address: "12 Pine St, Apt 4",
    price: { amount: "14000", currency: "USD" },
    hold_expires_at: new Date(Date.now() + HOLD_MINUTES * MINUTE_MS).toISOString(),
    missing: ["name", "phone"],
  });

  return {
    async start() {
      return { session_token: "mock-token", company_name: "Bright Home", greeting: "Hello! How can I help?", color: "#1a73e8", ai_answers: true };
    },
    async messages(_token, cursor): Promise<MessagePage> {
      const start = cursor ? messages.findIndex((message) => message.id === cursor) + 1 : 0;
      return { data: messages.slice(start), has_more: false };
    },
    async send(_token, input) {
      const existing = messages.find((message) => message.client_id === input.client_id);
      if (existing) return existing;
      const stored = add({ client_id: input.client_id, author: "visitor", body: input.body });
      const writing = add({ author: "ai", body: "", state: "writing" });
      setTimeout(() => {
        if (BOOKING_WORDS.test(input.body)) add({ id: writing.id, author: "ai", body: "Dina is free then. Please check and confirm.", proposal: proposal() });
        else add({ id: writing.id, author: "ai", body: "I can book a plumber. A visit starts from $140. Which day suits you?" });
      }, delay);
      return stored;
    },
    async person() {
      add({ author: "system", body: "A person from Bright Home has been asked." });
      return { is_open: false, opens_at: new Date(Date.now() + 14 * 60 * MINUTE_MS).toISOString(), contact_needed: true };
    },
    async contact() {
      return { is_open: false, contact_needed: false };
    },
    async confirm(_token, proposalId) {
      const card = messages.find((message) => message.proposal?.id === proposalId);
      const booked: WidgetProposal = { ...(card?.proposal ?? proposal()), state: "booked", order_number: "SO-512", missing: [] };
      return add({ id: card?.id, author: "ai", body: card?.body ?? "", proposal: booked });
    },
    stream(_token, onMessage, signal) {
      listeners.add(onMessage);
      return new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => {
          listeners.delete(onMessage);
          resolve();
        }),
      );
    },
  };
}
