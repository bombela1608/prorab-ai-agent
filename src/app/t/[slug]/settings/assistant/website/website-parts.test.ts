import { describe, expect, it } from "vitest";
import { embedCode, originsOf, SEEN_WITHIN_MS, seenState, wrongOrigin } from "./website-parts";

// PILOT-F3.3: the line of code for a website, the websites as lines, and "seen in the last 24 hours" in words.

const NOW = Date.parse("2026-12-20T18:00:00Z");

describe("the website chat settings", () => {
  it("give the line of code with the key of the widget", () => {
    expect(embedCode("https://widget.prorabagent.com", "wk_abc")).toBe('<script src="https://widget.prorabagent.com/widget.js?key=wk_abc" defer></script>');
  });

  it("read one website per line and name the first one that is not https", () => {
    expect(originsOf(" https://a.example \n\nhttps://b.example:8443\n")).toEqual(["https://a.example", "https://b.example:8443"]);
    expect(wrongOrigin("https://a.example\nwww.b.example\nhttp://c.example")).toBe("www.b.example");
    expect(wrongOrigin("https://a.example/")).toBeNull();
  });

  it("say seen only within the last 24 hours, and say so in words either way", () => {
    const seen = seenState(new Date(NOW - 90 * 60_000).toISOString(), NOW, "UTC");
    expect(seen.seen).toBe(true);
    expect(seen.text).toMatch(/^The chat was loaded on an allowed website in the last 24 hours, last at /);
    expect(seenState(new Date(NOW - SEEN_WITHIN_MS - 1).toISOString(), NOW, "UTC")).toEqual({ seen: false, text: expect.stringMatching(/^The chat was not loaded/) });
    expect(seenState(null, NOW, "UTC").seen).toBe(false);
  });
});
