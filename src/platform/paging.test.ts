import { describe, expect, it } from "vitest";
import { isAppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { DEFAULT_PAGE, MAX_PAGE, pageCursor, pageSize } from "./paging";

describe("the size of a page", () => {
  it("is first within 0 and the largest page, else the default", () => {
    expect(pageSize(undefined)).toBe(DEFAULT_PAGE);
    expect(pageSize(null)).toBe(DEFAULT_PAGE);
    expect(pageSize(10)).toBe(10);
    expect(pageSize(-5)).toBe(0);
    expect(pageSize(1000)).toBe(MAX_PAGE);
    expect(pageSize(80, 50)).toBe(50);
  });

  // #132: Number(NaN) went through as take: NaN.
  it("is the default page for a value that is not a number", () => {
    expect(pageSize(Number.NaN)).toBe(DEFAULT_PAGE);
    expect(pageSize("ten")).toBe(DEFAULT_PAGE);
    expect(pageSize(Number.NaN, 20)).toBe(20);
  });
});

describe("the cursor of a page", () => {
  it("is a UUID or nothing", () => {
    const id = newId();
    expect(pageCursor(id)).toBe(id);
    expect(pageCursor(null)).toBeNull();
    let refused: unknown;
    try {
      pageCursor("1; drop");
    } catch (error) {
      refused = error;
    }
    expect(isAppError(refused) && refused.code).toBe("VALIDATION");
  });
});
