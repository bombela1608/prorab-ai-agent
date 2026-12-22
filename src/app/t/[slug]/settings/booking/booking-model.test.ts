import { describe, expect, it } from "vitest";
import { bookingSchema, cancellationOf, customerSentence, ruleOf, valuesOf } from "./booking-model";

// PILOT-F8.6 (#457): the rule for late cancelling on Settings → Booking rules.

describe("the rule for late cancelling", () => {
  it("is the start value without a setting or with one that does not fit", () => {
    expect(cancellationOf([])).toEqual({ freeHours: 24, late: "ask", fee: 0 });
    expect(cancellationOf([{ key: "orders.cancellation", value: { freeHours: 24, late: "fee", fee: 0 } }])).toEqual({ freeHours: 24, late: "ask", fee: 0 });
    expect(cancellationOf([{ key: "orders.cancellation", value: { freeHours: 48, late: "fee", fee: 5000 } }])).toEqual({ freeHours: 48, late: "fee", fee: 5000 });
  });

  it("goes to the form and back", () => {
    expect(valuesOf({ freeHours: 24, late: "fee", fee: 5000 })).toEqual({ freeHours: "24", late: "fee", fee: "50.00" });
    expect(valuesOf({ freeHours: 0, late: "free", fee: 0 })).toEqual({ freeHours: "0", late: "free", fee: "" });
    expect(ruleOf({ freeHours: " 12 ", late: "ask", fee: "" })).toEqual({ freeHours: 12, late: "ask", fee: 0 });
    expect(ruleOf({ freeHours: "24", late: "fee", fee: "1,250.5" })).toEqual({ freeHours: 24, late: "fee", fee: 125050 });
  });

  it("checks the hours and the fee", () => {
    const problems = (values: { freeHours: string; late: "free" | "fee" | "ask"; fee: string }) => {
      const parsed = bookingSchema.safeParse(values);
      return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join("."));
    };
    expect(problems({ freeHours: "24", late: "ask", fee: "" })).toEqual([]);
    expect(problems({ freeHours: "721", late: "ask", fee: "" })).toEqual(["freeHours"]);
    expect(problems({ freeHours: "1.5", late: "ask", fee: "" })).toEqual(["freeHours"]);
    expect(problems({ freeHours: "24", late: "ask", fee: "ten" })).toEqual(["fee"]);
    expect(problems({ freeHours: "24", late: "fee", fee: "" })).toEqual(["fee"]);
    expect(problems({ freeHours: "24", late: "fee", fee: "0" })).toEqual(["fee"]);
  });

  it("says what the customer reads", () => {
    expect(customerSentence({ freeHours: 24, late: "ask", fee: 0 }, "USD")).toEqual({ visit: "June 12, 10:00", text: "You can cancel at no cost until June 11, 10:00. After that, please ask us." });
    expect(customerSentence({ freeHours: 3, late: "fee", fee: 5000 }, "USD").text).toBe("You can cancel at no cost until June 12, 07:00. After that, a late cancellation fee of $50.00 is charged.");
    expect(customerSentence({ freeHours: 24, late: "free", fee: 0 }, "USD").text).toBe("You can cancel at no cost at any time before the visit.");
  });
});
