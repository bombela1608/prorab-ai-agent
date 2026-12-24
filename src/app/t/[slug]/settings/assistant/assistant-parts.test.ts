import { describe, expect, it } from "vitest";
import { assistantValues, operatingHoursOf, SUGGESTED_HOURS } from "./assistant-parts";

const OWN = { weekly: { mon: [{ from: "08:00", to: "12:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [] };

describe("assistantValues", () => {
  it("reads the saved agent into the form", () => {
    expect(assistantValues({ name: "Mia", tone: "formal", operatingHours: { mode: "closed" }, instructions: "Ask for the address." })).toEqual({
      name: "Mia",
      tone: "formal",
      mode: "closed",
      hours: SUGGESTED_HOURS,
      instructions: "Ask for the address.",
    });
  });

  it("shows own hours, and the default for an unknown tone or hours", () => {
    expect(assistantValues({ name: "Mia", tone: "friendly", operatingHours: { mode: "own", hours: OWN }, instructions: null })).toMatchObject({ mode: "own", hours: OWN, instructions: "" });
    expect(assistantValues({ name: "Mia", tone: "loud", operatingHours: { mode: "sometimes" }, instructions: null })).toMatchObject({ tone: "friendly", mode: "always" });
  });
});

describe("operatingHoursOf", () => {
  it("sends the own hours only in the mode own", () => {
    expect(operatingHoursOf({ mode: "own", hours: OWN })).toEqual({ mode: "own", hours: OWN });
    expect(operatingHoursOf({ mode: "open", hours: OWN })).toEqual({ mode: "open" });
  });
});
