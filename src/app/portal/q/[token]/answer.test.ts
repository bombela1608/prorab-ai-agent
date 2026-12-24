import { describe, expect, it } from "vitest";
import { isUuid } from "@/platform/ids";
import { answerKey, refusalKey } from "./answer";

// The parts of the answers of a quote page (PILOT-F4.5) that need no server.

describe("refusalKey", () => {
  it("names a known reason, a refused transition as answered, a known code, and anything else as other", () => {
    expect(refusalKey({ code: "VALIDATION", reason: "required" })).toBe("required");
    expect(refusalKey({ code: "GUARD_FAILED", reason: "quote_expired" })).toBe("quote_expired");
    expect(refusalKey({ code: "INVALID_TRANSITION", reason: null })).toBe("answered");
    expect(refusalKey({ code: "RATE_LIMITED", reason: null })).toBe("RATE_LIMITED");
    expect(refusalKey({ code: "VALIDATION", reason: "something_new" })).toBe("other");
  });
});

describe("answerKey", () => {
  it("keeps the key of the form, so a form sent twice is one answer, and makes one when it is missing or no UUID", () => {
    const form = new FormData();
    form.set("key", "0196f000-0000-7000-8000-000000000001");
    expect(answerKey(form)).toBe("0196f000-0000-7000-8000-000000000001");
    form.set("key", "not a key");
    expect(isUuid(answerKey(form))).toBe(true);
    expect(answerKey(new FormData())).not.toBe(answerKey(new FormData()));
  });
});
