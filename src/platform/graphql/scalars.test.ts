import { describe, expect, it } from "vitest";
import { DateScalar } from "./scalars";

describe("the Date scalar", () => {
  it("takes a day of the calendar", () => {
    expect(DateScalar.parseValue("2028-02-29")).toBe("2028-02-29");
  });

  it("refuses a day that the calendar does not have, which a Date would roll into the next month", () => {
    for (const day of ["2025-02-31", "2027-02-29", "2025-13-01", "2025-04-31", "2025-00-10"]) expect(() => DateScalar.parseValue(day), day).toThrow(TypeError);
  });
});
