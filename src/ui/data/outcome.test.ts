import { describe, expect, it } from "vitest";
import { describeFailure, outcomeOf } from "./outcome";

describe("outcomeOf", () => {
  it("reads a success, a refusal with the current record, a top-level error and no connection", () => {
    expect(outcomeOf({ data: { employeeSave: { employee: { id: "1" }, errors: [] } } }, "employeeSave")).toEqual({ kind: "ok", value: { id: "1" } });
    expect(
      outcomeOf({ data: { employeeSave: { employee: { id: "1", version: 4 }, errors: [{ code: "CONFLICT", reason: "version_old", message: "m" }] } } }, "employeeSave"),
    ).toEqual({ kind: "refused", errors: [{ code: "CONFLICT", reason: "version_old", message: "m" }], current: { id: "1", version: 4 } });
    expect(outcomeOf({ error: { graphQLErrors: [{ message: "Sign in", extensions: { code: "UNAUTHENTICATED", requestId: "r1" } }] } }, "x")).toEqual({
      kind: "failed",
      code: "UNAUTHENTICATED",
      message: "Sign in",
      requestId: "r1",
    });
    expect(outcomeOf({ error: { networkError: new TypeError("Failed to fetch"), graphQLErrors: [] } }, "x")).toEqual({ kind: "offline" });
  });
});

describe("describeFailure", () => {
  const refused = (code: string, reason: string | null = null, field: string[] | null = null, current: unknown = null) => ({
    kind: "refused" as const,
    errors: [{ code, reason, message: "API text", field }],
    current,
  });

  it("puts VALIDATION at a known field, with the text of the reason", () => {
    expect(describeFailure(refused("VALIDATION", "taken", ["input", "fullName"]), new Set(["fullName"]))).toEqual({
      kind: "fields",
      errors: [{ name: "fullName", text: "This is already in use. Choose another one." }],
    });
  });

  it("puts VALIDATION of a nested field at the field, or inside the group that holds it", () => {
    const refused = (field: string[], reason: string) => ({ kind: "refused" as const, errors: [{ code: "VALIDATION", reason, message: "m", field }], current: null });
    expect(describeFailure(refused(["input", "address", "city"], "required"), new Set(["address.city"]))).toEqual({
      kind: "fields",
      errors: [{ name: "address.city", text: "Fill this in." }],
    });
    expect(describeFailure(refused(["input", "businessHours", "weekly", "tue", "1", "from"], "overlap"), new Set(["businessHours"]))).toEqual({
      kind: "fields",
      errors: [{ name: "businessHours.weekly.tue.1.from", text: "These hours overlap other hours of the same day." }],
    });
  });

  // #172: an error that no field shows came only with the next save.
  it("shows the errors of unknown fields with those of known ones", () => {
    const outcome = {
      kind: "refused" as const,
      errors: [
        { code: "VALIDATION", reason: "required", message: "m", field: ["input", "fullName"] },
        { code: "VALIDATION", reason: "taken", message: "m", field: ["input", "other"] },
      ],
      current: null,
    };
    expect(describeFailure(outcome, new Set(["fullName"]))).toEqual({ kind: "fields", errors: [{ name: "fullName", text: "Fill this in." }], others: ["This is already in use. Choose another one."] });
  });

  // #172: the key saved other values before; the record is loaded again, and the form takes a new key.
  it("loads the record again when the key was used with other values", () => {
    expect(describeFailure(refused("CONFLICT", "key_reused"))).toMatchObject({ kind: "message", reload: true });
  });

  it("shows VALIDATION of an unknown field as a message", () => {
    expect(describeFailure(refused("VALIDATION", "taken", ["input", "other"]), new Set(["fullName"]))).toEqual({ kind: "message", text: "This is already in use. Choose another one." });
  });

  it("offers both versions for version_old", () => {
    expect(describeFailure(refused("CONFLICT", "version_old", null, { version: 4 }))).toEqual({ kind: "conflict", current: { version: 4 } });
  });

  it("loads the record again after INVALID_TRANSITION and GUARD_FAILED", () => {
    expect(describeFailure(refused("GUARD_FAILED", "last_location"))).toEqual({ kind: "message", text: "The last location must stay. Add another location first.", reload: true });
    expect(describeFailure(refused("INVALID_TRANSITION"))).toEqual({ kind: "message", text: "API text", reload: true });
  });

  it("fills details into the text of a reason", () => {
    const failure = describeFailure({ kind: "refused", errors: [{ code: "GUARD_FAILED", reason: "travel_time", message: "m", details: { neededMinutes: 40, freeMinutes: 15 } }], current: null });
    expect(failure).toEqual({ kind: "message", text: "There is too little time to travel: 40 minutes are needed, 15 are free.", reload: true });
  });

  it.each([
    ["APPROVAL_REQUIRED", "This needs approval first."],
    ["LIMIT_REACHED", "Your plan does not include more of these. The owner can change the plan."],
    ["READ_ONLY", "This company is read-only, so nothing can be changed."],
    ["FORBIDDEN", "You have no permission for this. Ask an owner or admin."],
  ])("explains %s", (code, text) => {
    expect(describeFailure(refused(code))).toMatchObject({ kind: "message", text });
  });

  it("names the demo as the reason of READ_ONLY", () => {
    expect(describeFailure(refused("READ_ONLY", "demo"))).toEqual({ kind: "message", text: "Changes are switched off in the demo." });
  });

  it("handles top-level codes", () => {
    const failed = (code: string) => ({ kind: "failed" as const, code, message: "m", requestId: "r1" });
    expect(describeFailure(failed("UNAUTHENTICATED"))).toEqual({ kind: "signIn" });
    expect(describeFailure(failed("NOT_FOUND"))).toEqual({ kind: "message", text: "This no longer exists, or you have no access.", notFound: true });
    expect(describeFailure(failed("RATE_LIMITED"))).toMatchObject({ retry: true });
    expect(describeFailure(failed("INTERNAL"))).toEqual({ kind: "message", text: "Something went wrong on our side.", retry: true, reference: "r1" });
    expect(describeFailure({ kind: "offline" })).toEqual({ kind: "message", text: "No connection. Your input is kept.", retry: true });
  });
});
