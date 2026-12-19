import { describe, expect, it } from "vitest";
import { leadSchema } from "./lead-form";

describe("the lead form", () => {
  it("says how an email looks when it is not one (#258)", () => {
    const parsed = leadSchema.safeParse({ contactName: "Jane", contactPhone: "", contactEmail: "jane@", sourceId: "s1", need: "", estimatedValue: "" });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual(["Enter an email address, such as name@example.com."]);
  });
});
