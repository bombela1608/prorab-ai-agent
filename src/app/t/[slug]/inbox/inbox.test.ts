import { describe, expect, it } from "vitest";
import { enterAction } from "./composer-keys";
import { conversationActions, firstName, inboxFailure, inView, leadSourceKind, liveListChange, nextVisitOf, personOf, replyState, returnToAiBlock, viewOf, viewQuery, type InboxRow } from "./inbox-shared";

// PILOT-F2: the rules of the inbox that the pages and the fields share.

const key = (field: "reply" | "note", extra: Partial<Parameters<typeof enterAction>[0]> = {}) =>
  enterAction({ field, key: "Enter", shiftKey: false, composing: false, touch: false, ...extra });

describe("Enter in the fields of a conversation", () => {
  it("sends a reply, and Shift with Enter adds a line", () => {
    expect(key("reply")).toBe("send");
    expect(key("reply", { shiftKey: true })).toBe("type");
  });

  it("never sends an internal note, whatever the keys", () => {
    for (const shiftKey of [false, true]) for (const touch of [false, true]) expect(key("note", { shiftKey, touch })).toBe("type");
  });

  it("only the button sends on a phone, and Enter ends a word that an input method composes", () => {
    expect(key("reply", { touch: true })).toBe("type");
    expect(key("reply", { composing: true })).toBe("type");
    expect(enterAction({ field: "reply", key: "a", shiftKey: false, composing: false, touch: false })).toBe("type");
  });
});

describe("who may write", () => {
  const me = "member-me";
  it("opens the field for the assignee and closes it for a colleague, by first name", () => {
    expect(replyState({ status: "HUMAN_ACTIVE", assignee: { id: me, name: "Dana Brooks" } }, me)).toEqual({ kind: "mine" });
    expect(replyState({ status: "HUMAN_ACTIVE", assignee: { id: "other", name: "Sam Ortiz" } }, me)).toEqual({ kind: "colleague", name: "Sam" });
  });

  it("asks to take over from AI, takes from the queue, and has no field when resolved", () => {
    expect(replyState({ status: "AI_ACTIVE", assignee: null }, me)).toEqual({ kind: "ai" });
    expect(replyState({ status: "HUMAN_QUEUED", assignee: null }, me)).toEqual({ kind: "free" });
    expect(replyState({ status: "WAITING_CUSTOMER", assignee: null }, me)).toEqual({ kind: "free" });
    expect(replyState({ status: "RESOLVED", assignee: null }, me)).toEqual({ kind: "closed" });
    expect(replyState({ status: "CLOSED", assignee: null }, me)).toEqual({ kind: "closed" });
  });

  it("closes Return to AI by SMS or email, and while AI does not answer now", () => {
    expect(returnToAiBlock({ channel: { id: "c", kind: "SMS" } }, true)).toBe("channel");
    expect(returnToAiBlock({ channel: { id: "c", kind: "WEB" } }, false)).toBe("off");
    expect(returnToAiBlock({ channel: { id: "c", kind: "WEB" } }, true)).toBeNull();
  });
});

describe("views", () => {
  it("opens Waiting first, the longest waiting on top", () => {
    expect(viewOf(undefined)).toBe("waiting");
    expect(viewOf("nonsense")).toBe("waiting");
    expect(viewQuery("waiting", "me")).toEqual({ filter: { status: ["HUMAN_QUEUED"] }, sort: "OLDEST_FIRST" });
  });

  it("shows the open conversations of this member in Mine, and everything in All", () => {
    expect(viewQuery("mine", "me").filter).toEqual({ assigneeId: "me", status: ["HUMAN_ACTIVE", "WAITING_CUSTOMER"] });
    expect(viewQuery("all", "me").filter).toBeNull();
  });

  it("names the person by customer, visitor name, phone or email", () => {
    const none = { customer: null, visitorName: null, visitorPhone: null, visitorEmail: null };
    expect(personOf({ ...none, visitorEmail: "a@b.example" }, "Visitor")).toBe("a@b.example");
    expect(personOf({ ...none, customer: { id: "1", displayName: "Hill Cafe" }, visitorName: "Ann" }, "Visitor")).toBe("Hill Cafe");
    expect(personOf(none, "Visitor")).toBe("Visitor");
    expect(personOf({ ...none, visitorPhone: "+14155550134", visitorEmail: "a@b.example" }, "Visitor")).toBe("(415) 555-0134");
    expect(firstName("  Ben  Ortiz ")).toBe("Ben");
  });
});

// #164: findings of the review of the inbox.

const row = (extra: Partial<InboxRow> = {}): InboxRow => ({
  id: "c1",
  version: 3,
  status: "HUMAN_QUEUED",
  allowedEvents: [],
  visitorName: null,
  visitorPhone: null,
  visitorEmail: null,
  waitingSince: null,
  lastMessageAt: "2026-12-19T10:00:00.000Z",
  intent: null,
  summary: null,
  channel: { id: "ch", kind: "WEB" },
  customer: null,
  assignee: null,
  ...extra,
});

describe("live changes of the list (#164)", () => {
  it("puts a newer row in its place and keeps the rows loaded with Load more", () => {
    expect(liveListChange([row({ id: "a" }), row()], row({ version: 4, summary: "New text" }), "waiting", "me")).toEqual({ kind: "upsert", countChanged: false });
  });

  it("ignores a push older than the row it has, so a taken conversation never shows as free again", () => {
    const taken = row({ version: 5, status: "HUMAN_ACTIVE", assignee: { id: "sam", name: "Sam Ortiz" } });
    expect(liveListChange([taken], row({ version: 4 }), "all", "me")).toEqual({ kind: "ignore", countChanged: false });
  });

  it("adds a conversation that newly belongs to the view, and leaves out one that does not", () => {
    expect(liveListChange([], row({ id: "new" }), "waiting", "me")).toEqual({ kind: "upsert", countChanged: true });
    expect(liveListChange([], row({ id: "new", status: "AI_ACTIVE" }), "waiting", "me")).toEqual({ kind: "ignore", countChanged: true });
  });

  it("counts the waiting conversations again only when a status changed", () => {
    expect(liveListChange([row()], row({ version: 4, status: "HUMAN_ACTIVE", assignee: { id: "me", name: "Me" } }), "all", "me")).toEqual({ kind: "upsert", countChanged: true });
  });

  it("knows which rows a view shows", () => {
    expect(inView(row(), "waiting", "me")).toBe(true);
    expect(inView(row({ status: "HUMAN_ACTIVE", assignee: { id: "me", name: "Me" } }), "mine", "me")).toBe(true);
    expect(inView(row({ status: "HUMAN_ACTIVE", assignee: { id: "sam", name: "Sam" } }), "mine", "me")).toBe(false);
    expect(inView(row({ status: "CLOSED" }), "all", "me")).toBe(true);
  });
});

describe("the actions of a conversation (#164)", () => {
  it("follow the events the server allows, not a copy of the workflow", () => {
    const queued = row({ allowedEvents: ["staff_accepted", "staff_resolved", "marked_spam"] });
    expect(conversationActions(queued, "me")).toEqual({ take: true, resolve: true, returnToAi: false, spam: true });
    expect(conversationActions(row({ allowedEvents: [] }), "me")).toEqual({ take: false, resolve: false, returnToAi: false, spam: false });
  });

  it("does not offer to take what this member has already", () => {
    const mine = row({ status: "HUMAN_ACTIVE", assignee: { id: "me", name: "Me" }, allowedEvents: ["staff_accepted", "staff_resolved", "returned_to_ai", "marked_spam"] });
    expect(conversationActions(mine, "me")).toEqual({ take: false, resolve: true, returnToAi: true, spam: true });
  });
});

describe("a lead made from a conversation (#164)", () => {
  it("gets the source of the channel it came by", () => {
    expect(leadSourceKind("WEB")).toBe("chat");
    expect(leadSourceKind("SMS")).toBe("phone");
    expect(leadSourceKind("PHONE")).toBe("phone");
    expect(leadSourceKind("EMAIL")).toBe("email");
    expect(leadSourceKind("FACEBOOK")).toBeNull();
  });
});

describe("the next visit of the customer (#164)", () => {
  const now = Date.parse("2026-12-19T12:00:00.000Z");
  const visit = (startsAt: string, status = "SCHEDULED") => ({ id: startsAt, status, startsAt });
  it("is the earliest planned visit still ahead, from all the orders", () => {
    const orders = [{ appointments: [visit("2026-12-10T09:00:00.000Z"), visit("2026-12-22T09:00:00.000Z")] }, { appointments: [visit("2026-12-20T09:00:00.000Z"), visit("2026-12-19T13:00:00.000Z", "CANCELLED")] }];
    expect(nextVisitOf(orders, now)?.startsAt).toBe("2026-12-20T09:00:00.000Z");
    expect(nextVisitOf([{ appointments: [visit("2026-12-10T09:00:00.000Z")] }], now)).toBeUndefined();
  });
});

describe("a failed change in the inbox (#164)", () => {
  it("opens sign-in when the session ended", () => {
    expect(inboxFailure({ kind: "failed", code: "UNAUTHENTICATED", message: "", requestId: null })).toEqual({ kind: "signIn" });
  });

  it("says the reason with its details, and loads again when someone else changed it", () => {
    expect(inboxFailure({ kind: "refused", errors: [{ code: "CONFLICT", reason: "taken_by_other", message: "m" }], current: null })).toEqual({
      kind: "message",
      text: "Another team member is already answering this conversation.",
      reload: true,
    });
    expect(inboxFailure({ kind: "refused", errors: [{ code: "CONFLICT", reason: "version_old", message: "m" }], current: { id: "c1" } })).toEqual({
      kind: "message",
      text: "Someone changed this in the meantime. Load the page again to see the change.",
      reload: true,
    });
    expect(inboxFailure({ kind: "offline" })).toEqual({ kind: "message", text: "No connection. Your input is kept.", reload: false });
  });
});
