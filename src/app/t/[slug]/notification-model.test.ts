import { describe, expect, it } from "vitest";
import { setWaitingSound, waitingSoundOn } from "@/ui/data/waiting-sound";
import { bellItems, newlyWaiting, titleWithWaiting, type NotificationRow } from "./notification-model";
import { recordHref } from "./record-links";

// PILOT-F9: what the bell, the message for waiting conversations and the title of the tab show.

const NOW = Date.parse("2026-12-19T12:00:00Z");
const row = (id: string, type: string | null, minutesAgo: number, read = false): NotificationRow => ({
  id,
  version: 1,
  createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
  title: `Notice ${id}`,
  subject: type ? { type: type as never, id: `${id}-record`, label: id } : null,
  readAt: read ? "2026-12-19T11:00:00Z" : null,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) };
}

describe("notification model", () => {
  it("shows the kind of record, how long ago, and which notices are new", () => {
    expect(bellItems([row("a", "CONVERSATION", 2), row("b", null, 90, true)], NOW)).toEqual([
      { id: "a", title: "Notice a", meta: "Conversation · 2 min", unread: true },
      { id: "b", title: "Notice b", meta: "1 h", unread: false },
    ]);
  });

  it("tells of a waiting conversation only when it is new since the last look", () => {
    const first = [row("a", "CONVERSATION", 5), row("b", "LEAD", 3)];
    expect(newlyWaiting(null, first)).toEqual([]);
    const later = [...first, row("c", "CONVERSATION", 0), row("d", "INVOICE", 0)];
    expect(newlyWaiting(new Set(["a", "b"]), later).map((entry) => entry.id)).toEqual(["c"]);
  });

  it("puts the number of waiting conversations before the title of the tab, once", () => {
    expect(titleWithWaiting("Inbox", 2)).toBe("(2) Inbox");
    expect(titleWithWaiting("(2) Inbox", 3)).toBe("(3) Inbox");
    expect(titleWithWaiting("(3) Inbox", 0)).toBe("Inbox");
  });

  it("leads each notice to the page of its record", () => {
    expect(recordHref("alpha", { type: "CONVERSATION", id: "c1" })).toBe("/t/alpha/inbox/c1");
    expect(recordHref("alpha", { type: "APPOINTMENT", id: "v1" })).toBe("/t/alpha/calendar?visit=v1");
    expect(recordHref("alpha", { type: "LEAD", id: "l1" })).toBe("/t/alpha/leads/l1");
    expect(recordHref("alpha", { type: "QUOTE", id: "q1" })).toBeNull();
  });

  it("keeps the sound off at the start, and keeps the choice of the device", () => {
    const storage = memoryStorage();
    expect(waitingSoundOn(storage)).toBe(false);
    expect(setWaitingSound(true, storage)).toBe(true);
    expect(setWaitingSound(false, storage)).toBe(false);
    expect(setWaitingSound(true, null)).toBe(false);
  });
});
