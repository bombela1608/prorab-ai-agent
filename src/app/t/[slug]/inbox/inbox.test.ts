import { describe, expect, it } from "vitest";
import { enterAction } from "./composer-keys";
import { firstName, personOf, replyState, returnToAiBlock, viewOf, viewQuery } from "./inbox-shared";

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

  it("closes Return to AI by SMS or email, and while no AI answers", () => {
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
