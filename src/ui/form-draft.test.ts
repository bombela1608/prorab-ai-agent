import { describe, expect, it } from "vitest";
import { draftValues } from "./form-draft";

// #172: the draft that a form keeps before sign-in holds no password.
describe("the draft of a form", () => {
  it("leaves out the values of password inputs, also nested ones, and keeps the rest", () => {
    const values = { fullName: "Dina Roy", currentPassword: "old secret", change: { newPassword: "new secret", note: "x" } };
    expect(draftValues(values, ["currentPassword", "change.newPassword"])).toEqual({ fullName: "Dina Roy", change: { note: "x" } });
    // The values of the form stay as they are.
    expect(values.currentPassword).toBe("old secret");
  });
});
