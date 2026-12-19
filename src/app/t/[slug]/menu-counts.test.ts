import { describe, expect, it } from "vitest";
import { countOrNothing } from "./menu-counts";

describe("a count of the menu", () => {
  it("is the count when its query answers", async () => {
    expect(await countOrNothing(Promise.resolve(3))).toBe(3);
  });

  it("is left out when its query fails, so the page still opens", async () => {
    expect(await countOrNothing(Promise.reject(new Error("The count failed.")))).toBeNull();
  });
});
