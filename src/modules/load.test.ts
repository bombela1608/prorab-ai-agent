import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// Every module loads when it is the first one imported (#219): a loop of imports between modules would leave a
// function undefined while a module sets itself up, which only the order of the app and the worker hides.
const MODULES = readdirSync(new URL(".", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/index.ts`, import.meta.url))).map((entry) => entry.name);

describe("loading modules", () => {
  it.each(MODULES)("loads %s first", async (name) => {
    vi.resetModules();
    await expect(import(`@/modules/${name}/index.ts`)).resolves.toBeDefined();
  });
});
