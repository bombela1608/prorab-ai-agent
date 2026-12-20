import { afterEach, describe, expect, it, vi } from "vitest";

// The integration specs use the database of .env.local. A database behind the migrations of the checkout made them fail
// on a missing column, so Playwright migrates it before any test runs.

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
});

describe("the global setup of the end-to-end tests", () => {
  it("migrates the database first, before the warm-up and any test", async () => {
    const config = (await import("../playwright.config")).default;
    expect(config.globalSetup).toEqual(["./e2e/setup/migrate.ts", "./e2e/setup/warm-up.ts"]);
  });

  it("applies the migrations of this checkout with prisma migrate deploy", async () => {
    const { execFileSync } = await import("node:child_process");
    (await import("../e2e/setup/migrate")).default();
    expect(execFileSync).toHaveBeenCalledWith("npx", ["prisma", "migrate", "deploy"], expect.anything());
  });
});
