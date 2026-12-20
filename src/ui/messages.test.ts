import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { hasMessage, reasonText, t } from "./messages";

describe("messages", () => {
  it("fills values into a text", () => {
    expect(t("employees.saved", { name: "Dina Roy" })).toBe("Dina Roy is saved.");
  });

  it("gives the key itself for a missing text, so the gap is visible", () => {
    expect(t("nothing.here" as never)).toBe("nothing.here");
  });

  it("has a text for every reason of the API", () => {
    const table = readFileSync("docs/api/README.md", "utf8");
    const reasons = [...table.matchAll(/^\| `[A-Z_]+` \| (.+?) \|/gm)].flatMap((match) => [...match[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    expect(reasons.length).toBeGreaterThan(40);
    expect(reasons.filter((reason) => !hasMessage(`errors.${reason}`))).toEqual([]);
  });

  it("uses the API message when a reason has no text", () => {
    expect(reasonText("brand_new_reason", "Fallback from the API")).toBe("Fallback from the API");
    expect(reasonText("too_many", "x", { limit: 5 })).toBe("The limit of 5 is reached.");
  });

  it("uses the API message when a text names a value the answer does not give (#353)", () => {
    expect(reasonText("time_too_old", "This time is too long ago.", { hours: 24 })).toBe("This time is too long ago. Choose a time in the last 24 hours.");
    expect(reasonText("time_too_old", "This time is too long ago.")).toBe("This time is too long ago.");
  });

  it("says what is wrong for the catch-all reason `invalid`, as the API names it (#258)", () => {
    expect(reasonText("invalid", "The current password is wrong.")).toBe("The current password is wrong.");
    expect(reasonText("invalid", "")).toBe("This value cannot be used. Check it and try again.");
  });

  it("writes the channels as names, with a capital, since they stand alone as labels (#357)", () => {
    const names = Object.values(en.inbox.channel);
    expect(names.filter((name) => name[0] !== name[0].toUpperCase())).toEqual([]);
  });
});
