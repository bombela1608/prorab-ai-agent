import { describe, expect, it } from "vitest";
import { assistantValues, hasOpenDay, operatingHoursOf, readinessOf, SUGGESTED_HOURS } from "./assistant-parts";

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

describe("the list before AI is switched on", () => {
  const ready = { services: [{ name: "AC repair", priced: true, place: "CUSTOMER" as const }], openingHours: true, documents: 1 };

  it("has every item done for a company with priced services, hours and a document", () => {
    expect(readinessOf(ready, null).map((item) => [item.key, item.done])).toEqual([
      ["prices", true],
      ["places", true],
      ["hours", true],
      ["knowledge", true],
    ]);
  });

  it("names up to three services without a price and counts the rest", () => {
    const services = ["A", "B", "C", "D", "E"].map((name) => ({ name, priced: name === "A", place: "LOCATION" as const }));
    const [prices, places] = readinessOf({ ...ready, services }, null);
    expect(prices).toEqual({ key: "prices", done: false, values: { count: 4, names: "B, C, D", more: 1 } });
    expect(places.values).toEqual({ customer: 0, location: 5 });
  });

  it("misses services, hours and knowledge of a new company, and counts instructions as knowledge", () => {
    const empty = { services: [], openingHours: false, documents: 0 };
    expect(readinessOf(empty, null).filter((item) => !item.done).map((item) => item.key)).toEqual(["prices", "places", "hours", "knowledge"]);
    expect(readinessOf(empty, "Ask for the address first.").find((item) => item.key === "knowledge")?.done).toBe(true);
    expect(readinessOf(empty, "   ").find((item) => item.key === "knowledge")?.done).toBe(false);
  });

  it("leaves out what the person may not read", () => {
    expect(readinessOf({ services: null, openingHours: null, documents: null }, null)).toEqual([]);
  });

  it("finds an open day in the business hours", () => {
    expect(hasOpenDay({ weekly: { mon: [], sat: [{ from: "09:00", to: "12:00" }] } })).toBe(true);
    expect(hasOpenDay({ weekly: { mon: [], tue: [] } })).toBe(false);
    expect(hasOpenDay(null)).toBe(false);
  });
});
