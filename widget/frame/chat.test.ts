import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ApiError, OfflineError, type MessagePage, type Transport, type WidgetMessage } from "./api";
import { Chat, START_RETRY_MS } from "./chat";
import { messageParts } from "./links";
import { sha256Words, solveProof, zeroBits } from "./proof";

// PILOT-F1: the chat in the frame, with a transport of the test in place of the server.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 10, minute)).toISOString();
const message = (id: string, author: WidgetMessage["author"], body: string, minute: number, extra: Partial<WidgetMessage> = {}): WidgetMessage => ({
  id,
  author,
  body,
  state: "done",
  created_at: at(minute),
  ...extra,
});
const session = { session_token: "token-1", company_name: "Bright Home", greeting: "Hello!", ai_answers: true };

function transport(overrides: Partial<Transport> = {}): Transport {
  return {
    start: vi.fn(async () => session),
    messages: vi.fn(async (): Promise<MessagePage> => ({ data: [], has_more: false })),
    send: vi.fn(async (_token, input) => message(`server-${input.client_id}`, "visitor", input.body, 1, { client_id: input.client_id })),
    person: vi.fn(async () => ({ is_open: false, opens_at: at(30), contact_needed: true })),
    contact: vi.fn(async () => ({ is_open: false, contact_needed: false })),
    confirm: vi.fn(async () => message("m-booked", "system", "Booked", 5)),
    // The stream stays open until the test ends the chat.
    stream: vi.fn((_token, _onMessage, signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))),
    ...overrides,
  };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key), values };
}

function chatWith(api: Transport, storage: ReturnType<typeof memoryStorage> | null = memoryStorage(), now = () => Date.parse(at(0)), wait: (ms: number) => Promise<void> = async () => undefined) {
  return new Chat({ publicKey: "wk_test", locale: "en", transport: api, storage, now, wait });
}

describe("starting the chat", () => {
  it("keeps the token in the storage of the frame and resumes the conversation with it", async () => {
    const storage = memoryStorage();
    const api = transport({ messages: vi.fn(async () => ({ data: [message("m1", "visitor", "My sink is blocked", 1)], has_more: false })) });
    const first = chatWith(api, storage);
    await first.start();
    first.close();
    expect(storage.values.get("prorab-chat:wk_test")).toBe("token-1");

    const second = chatWith(api, storage);
    await second.start();
    second.close();
    expect(api.start).toHaveBeenLastCalledWith({ public_key: "wk_test", locale: "en", resume_token: "token-1" });
    expect(second.current.messages.map((shown) => shown.body)).toEqual(["My sink is blocked"]);
  });

  it("works without storage, as when the browser refuses it", async () => {
    const chat = chatWith(transport(), null);
    await chat.start();
    chat.close();
    expect(chat.current.phase).toBe("ready");
  });

  it("solves the proof of work without asking the visitor", async () => {
    const challenge = { challenge: "abc", bits: 8 };
    const start = vi
      .fn<Transport["start"]>()
      .mockRejectedValueOnce(new ApiError(429, "RATE_LIMITED", "proof_needed", null, challenge))
      .mockResolvedValueOnce(session);
    const chat = chatWith(transport({ start }));
    await chat.start();
    chat.close();
    const { proof } = start.mock.calls[1][0];
    expect(createHash("sha256").update(`abc${proof!.nonce}`).digest()[0]).toBe(0);
    expect(chat.current.phase).toBe("ready");
  });

  it("tries again after a lost connection, a limit or a fault of the server, and keeps the button", async () => {
    const start = vi
      .fn<Transport["start"]>()
      .mockRejectedValueOnce(new OfflineError())
      .mockRejectedValueOnce(new ApiError(429, "RATE_LIMITED", null, 42, null))
      .mockRejectedValueOnce(new ApiError(503, "INTERNAL", null, null, null))
      .mockImplementation(transport().start);
    const waits: number[] = [];
    const api = transport({ start });
    const chat = new Chat({ publicKey: "wk_test", locale: "en", transport: api, storage: memoryStorage(), wait: async (ms) => void waits.push(ms) });
    const phases: string[] = [];
    chat.subscribe((state) => phases.push(state.phase));
    await chat.start();
    expect(chat.current.phase).toBe("ready");
    expect(phases).not.toContain("unavailable");
    // Retry-After of the limit counts; otherwise the waits of START_RETRY_MS.
    expect(waits.slice(0, 3)).toEqual([START_RETRY_MS[0], 42_000, START_RETRY_MS[2]]);
  });

  it("is unavailable when the key is unknown, so the button stays hidden", async () => {
    const chat = chatWith(transport({ start: vi.fn().mockRejectedValue(new ApiError(404, "NOT_FOUND", null, null, null)) }));
    await chat.start();
    expect(chat.current.phase).toBe("unavailable");
  });
});

describe("sending", () => {
  it("shows the message at once, then waits for the answer", async () => {
    let store!: (value: WidgetMessage) => void;
    const chat = chatWith(transport({ send: vi.fn(() => new Promise<WidgetMessage>((resolve) => (store = resolve))) }));
    await chat.start();
    const sent = chat.send("My sink is blocked", "c1");
    expect(chat.current.messages).toMatchObject([{ body: "My sink is blocked", sending: true }]);
    expect(chat.current.answerPending).toBe(true);
    store(message("s1", "visitor", "My sink is blocked", 1, { client_id: "c1" }));
    await sent;
    chat.close();
    expect(chat.current.messages).toMatchObject([{ id: "s1", body: "My sink is blocked" }]);
    expect(chat.current.messages[0].sending).toBeUndefined();
  });

  it("keeps a failed message in the field, and sends it again with the same client id", async () => {
    const send = vi.fn<Transport["send"]>().mockRejectedValueOnce(new OfflineError()).mockImplementation(async (_t, input) => message("s1", "visitor", input.body, 1, { client_id: input.client_id }));
    const chat = chatWith(transport({ send }));
    await chat.start();
    await chat.send("Hello", "c1");
    expect(chat.current.failed).toEqual({ clientId: "c1", body: "Hello" });
    expect(chat.current.messages).toEqual([]);
    expect(chat.current.offline).toBe(true);
    await chat.retry();
    chat.close();
    expect(send.mock.calls.map((call) => call[1].client_id)).toEqual(["c1", "c1"]);
    expect(chat.current.failed).toBeNull();
    expect(chat.current.messages).toHaveLength(1);
  });

  it("tells when the next message can be sent above the limit", async () => {
    const now = Date.parse(at(0));
    // The limit has not ended yet: its wait does not end in this test.
    const never = (ms: number) => (ms === 42_000 ? new Promise<void>(() => {}) : Promise.resolve());
    const chat = chatWith(transport({ send: vi.fn().mockRejectedValue(new ApiError(429, "RATE_LIMITED", null, 42, null)) }), memoryStorage(), () => now, never);
    await chat.start();
    await chat.send("One more");
    chat.close();
    expect(chat.current.limitUntil).toBe(now + 42_000);
    expect(chat.limited()).toBe(true);
  });

  it("lets the visitor send again when the limit ends, without another message", async () => {
    const waits = new Map<number, () => void>();
    const wait = (ms: number) => (ms === 42_000 ? new Promise<void>((resolve) => waits.set(ms, resolve)) : Promise.resolve());
    const chat = chatWith(transport({ send: vi.fn().mockRejectedValueOnce(new ApiError(429, "RATE_LIMITED", null, 42, null)) }), memoryStorage(), undefined, wait);
    await chat.start();
    await chat.send("One more");
    expect(chat.current.limitUntil).not.toBeNull();
    // The window shows the limit from the state, so the state must change when it ends.
    expect([...waits.keys()]).toEqual([42_000]);
    waits.get(42_000)!();
    await vi.waitFor(() => expect(chat.current.limitUntil).toBeNull());
    chat.close();
  });

  it("offers only the person above the hourly limits of the company", async () => {
    const chat = chatWith(transport({ send: vi.fn().mockRejectedValue(new ApiError(429, "RATE_LIMITED", "person_only", 600, null)) }));
    await chat.start();
    await chat.send("Hello");
    chat.close();
    expect(chat.current.onlyPerson).toBe(true);
  });

  it("starts a new session once when the token has expired", async () => {
    const send = vi.fn<Transport["send"]>().mockRejectedValueOnce(new ApiError(401, "UNAUTHENTICATED", null, null, null)).mockImplementation(async (_t, input) => message("s1", "visitor", input.body, 1, input));
    const api = transport({ send });
    const chat = chatWith(api);
    await chat.start();
    await chat.send("Hello", "c1");
    chat.close();
    expect(api.start).toHaveBeenCalledTimes(2);
    expect(chat.current.messages).toHaveLength(1);
  });
});

describe("receiving", () => {
  it("loads the messages after the last one, page by page, after a lost connection", async () => {
    const messages = vi
      .fn<Transport["messages"]>()
      .mockResolvedValueOnce({ data: [message("m1", "visitor", "Hi", 1)], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "person", "Ben here", 2, { author_name: "Ben" })], next_cursor: "m2", has_more: true })
      .mockResolvedValueOnce({ data: [message("m3", "person", "Friday works", 3, { author_name: "Ben" })], has_more: false });
    const chat = chatWith(transport({ messages }));
    await chat.start();
    await chat.loadMissed();
    chat.close();
    expect(messages.mock.calls.map((call) => call[1])).toEqual([undefined, "m1", "m2"]);
    expect(chat.current.messages.map((shown) => shown.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("counts new answers on the closed button and clears them when opened", async () => {
    const messages = vi
      .fn<Transport["messages"]>()
      .mockResolvedValueOnce({ data: [message("m1", "visitor", "Hi", 1)], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "person", "Hello", 2), message("m3", "system", "Ben joined", 3)], has_more: false });
    const chat = chatWith(transport({ messages }));
    await chat.start();
    await chat.loadMissed();
    chat.close();
    expect(chat.current.unread).toBe(2);
    chat.setOpen(true);
    expect(chat.current.unread).toBe(0);
  });

  it("removes a dropped message and shows a written one", async () => {
    const messages = vi
      .fn<Transport["messages"]>()
      .mockResolvedValueOnce({ data: [message("m1", "ai", "", 1, { state: "writing" })], has_more: false })
      .mockResolvedValueOnce({ data: [message("m1", "ai", "", 1, { state: "dropped" })], has_more: false });
    const chat = chatWith(transport({ messages }));
    await chat.start();
    expect(chat.current.answerPending).toBe(true);
    await chat.loadMissed();
    chat.close();
    expect(chat.current.messages).toEqual([]);
  });

  it("connects the stream again after it was lost, and loads what it missed", async () => {
    let calls = 0;
    const stream = vi.fn<Transport["stream"]>(async (_token, _onMessage, signal) => {
      calls += 1;
      if (calls === 1) throw new OfflineError();
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    });
    const messages = vi.fn<Transport["messages"]>(async () => ({ data: [], has_more: false }));
    const chat = chatWith(transport({ stream, messages }));
    await chat.start();
    await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(2));
    chat.close();
    expect(messages.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

// #151: faults found in a review of the frame.
describe("review of the frame", () => {
  it("shows that an answer is being written only when the AI answers (item 1)", async () => {
    const chat = chatWith(transport({ start: vi.fn(async () => ({ ...session, ai_answers: false })) }));
    await chat.start();
    await chat.send("Is Friday possible?", "c1");
    chat.close();
    expect(chat.current.answerPending).toBe(false);
  });

  it("loads again from before an answer that is still being written, so its change arrives (item 3)", async () => {
    const messages = vi
      .fn<Transport["messages"]>()
      .mockResolvedValueOnce({ data: [message("m1", "visitor", "Hi", 1), message("m2", "ai", "", 2, { state: "writing" }), message("m3", "system", "Saved", 3)], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "ai", "Friday works", 2), message("m3", "system", "Saved", 3)], has_more: false });
    const chat = chatWith(transport({ messages }));
    await chat.start();
    await chat.loadMissed();
    chat.close();
    expect(messages.mock.calls[1][1]).toBe("m1");
    expect(chat.current.messages.find((shown) => shown.id === "m2")).toMatchObject({ body: "Friday works", state: "done" });
  });

  it("counts an answer on the closed button once it is done, also when it was first being written (item 4)", async () => {
    const messages = vi
      .fn<Transport["messages"]>()
      .mockResolvedValueOnce({ data: [message("m1", "visitor", "Hi", 1)], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "ai", "", 2, { state: "writing" })], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "ai", "Hello", 2)], has_more: false })
      .mockResolvedValueOnce({ data: [message("m2", "ai", "Hello", 2)], has_more: false });
    const chat = chatWith(transport({ messages }));
    await chat.start();
    await chat.loadMissed();
    expect(chat.current.unread).toBe(0);
    await chat.loadMissed();
    expect(chat.current.unread).toBe(1);
    await chat.loadMissed();
    chat.close();
    expect(chat.current.unread).toBe(1);
  });

  it("joins a burst of stream events into one load at a time (item 7)", async () => {
    let onMessage!: () => void;
    const stream = vi.fn<Transport["stream"]>((_token, listener, signal) => {
      onMessage = listener as () => void;
      return new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    });
    let running = 0;
    let most = 0;
    const messages = vi.fn<Transport["messages"]>(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return { data: [message("m1", "visitor", "Hi", 1)], has_more: false };
    });
    const chat = chatWith(transport({ stream, messages }));
    await chat.start();
    await vi.waitFor(() => expect(stream).toHaveBeenCalled());
    const before = messages.mock.calls.length;
    for (let index = 0; index < 5; index++) onMessage();
    await vi.waitFor(() => expect(running).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    chat.close();
    expect(most).toBe(1);
    // One load for the first event and one more for those that came during it.
    expect(messages.mock.calls.length - before).toBeLessThanOrEqual(2);
  });
});

describe("a person", () => {
  it("asks for a contact when the office needs one, and can be skipped", async () => {
    const chat = chatWith(transport());
    await chat.start();
    await chat.askPerson();
    expect(chat.current.person).toMatchObject({ kind: "asked", person: { is_open: false, contact_needed: true } });
    expect(chat.current.aiAnswers).toBe(false);
    chat.skipContact();
    chat.close();
    expect(chat.current.person).toEqual({ kind: "done" });
  });
});

describe("links in messages", () => {
  const hosts = ["prorabagent.com"];

  it("makes only https links to our hosts and the host of the company clickable", () => {
    expect(messageParts("See https://bright.prorabagent.com/p/1. Or http://prorabagent.com and https://evil.example/x", hosts)).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "https://bright.prorabagent.com/p/1", href: "https://bright.prorabagent.com/p/1" },
      { kind: "text", text: ". Or http://prorabagent.com and https://evil.example/x" },
    ]);
  });

  // Review of #685: cleanText keeps addresses without a scheme, so the chat must never make them links, ours neither.
  it("keeps an address without https:// as text, also www. and one of our hosts", () => {
    const text = "Send it to evil.example/?d=123 or www.evil.example, or see bright.prorabagent.com/p/1 and www.prorabagent.com.";
    expect(messageParts(text, hosts)).toEqual([{ kind: "text", text }]);
  });

  it("keeps a host that only ends like ours as text", () => {
    expect(messageParts("https://notprorabagent.com/a https://user@prorabagent.com/", hosts)).toEqual([{ kind: "text", text: "https://notprorabagent.com/a https://user@prorabagent.com/" }]);
  });
});

describe("the hash of the proof", () => {
  it("is SHA-256", () => {
    for (const text of ["", "abc", "x".repeat(200)]) {
      const expected = createHash("sha256").update(text).digest();
      const words = sha256Words(new TextEncoder().encode(text));
      expect(Array.from(words, (word) => word.toString(16).padStart(8, "0")).join("")).toBe(expected.toString("hex"));
    }
  });

  it("finds a nonce with the zero bits asked for", async () => {
    const nonce = await solveProof("challenge", 12);
    expect(zeroBits(sha256Words(new TextEncoder().encode(`challenge${nonce}`)))).toBeGreaterThanOrEqual(12);
  });

  // #151 item 6: about a million hashes froze the frame on a slow phone.
  it("lets the page run while it searches", async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 0);
    const nonce = await solveProof("challenge", 16);
    clearInterval(timer);
    expect(zeroBits(sha256Words(new TextEncoder().encode(`challenge${nonce}`)))).toBeGreaterThanOrEqual(16);
    expect(ticks).toBeGreaterThan(0);
  });
});
