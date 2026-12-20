import { describe, expect, it } from "vitest";
import { errorsWithoutInput, leafErrors } from "./form-errors";

// A refused check on a value that has no input of its own must still say so (#378): the Save of a location stopped
// without a word when its stored hours or address held a value the form does not show.

const errors = {
  name: { type: "too_small", message: "This field is needed." },
  address: { country: { type: "too_small", message: "Choose the country." } },
  businessHours: {
    exceptions: { type: "invalid_type", message: "Invalid input: expected array, received undefined" },
    weekly: { mon: [{ from: { type: "invalid_format", message: "Use HH:MM." } }] },
  },
};

describe("leafErrors", () => {
  it("lists each refused value with its path", () => {
    expect(leafErrors(errors)).toEqual([
      { name: "name", message: "This field is needed." },
      { name: "address.country", message: "Choose the country." },
      { name: "businessHours.exceptions", message: "Invalid input: expected array, received undefined" },
      { name: "businessHours.weekly.mon.0.from", message: "Use HH:MM." },
    ]);
  });
});

describe("errorsWithoutInput", () => {
  const labels = new Map([
    ["businessHours", "Opening hours"],
    ["address", "Address"],
  ]);

  it("names the errors that no input of the form shows, by the label of their group", () => {
    const shown = new Set(["name", "address.country", "businessHours.weekly.mon.0.from"]);
    expect(errorsWithoutInput(errors, (name) => shown.has(name), labels)).toEqual(["Opening hours: Invalid input: expected array, received undefined"]);
  });

  it("gives the message alone when no group has a label", () => {
    expect(errorsWithoutInput({ hidden: { type: "x", message: "Something is wrong." } }, () => false, labels)).toEqual(["Something is wrong."]);
  });

  it("lists nothing when every error has its input", () => {
    expect(errorsWithoutInput(errors, () => true, labels)).toEqual([]);
  });
});
