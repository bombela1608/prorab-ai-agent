import { describe, expect, it } from "vitest";
import { restartTour, savedStep } from "./tour";

function memory(): Storage {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) } as Storage;
}

describe("the step kept in the session storage", () => {
  it("continues at the saved step after a reload", () => {
    const storage = memory();
    storage.setItem("tour:office", "4");
    expect(savedStep(storage, "office", 12)).toBe(4);
    expect(savedStep(storage, "phone", 5)).toBe(0);
  });

  it("starts at step 1 with a value that is no step of the tour", () => {
    const storage = memory();
    for (const value of ["12", "-1", "2.5", "x", ""]) {
      storage.setItem("tour:office", value);
      expect(savedStep(storage, "office", 12), value).toBe(0);
    }
    expect(savedStep(null, "office", 12)).toBe(0);
  });

  it("starts again at step 1 after restartTour", () => {
    const storage = memory();
    storage.setItem("tour:office", "7");
    restartTour("office", storage);
    expect(savedStep(storage, "office", 12)).toBe(0);
  });
});
