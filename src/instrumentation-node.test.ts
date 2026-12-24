import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "@/platform/log";
import { checkSettingsOrStop } from "./instrumentation-node";

vi.mock("@/platform/config", async (original) => ({
  ...(await original<typeof import("@/platform/config")>()),
  loadConfig: () => ({ TRUSTED_PROXIES: 0 }),
  settingWarnings: (settings: { TRUSTED_PROXIES: number }) => (settings.TRUSTED_PROXIES === 0 ? ["TRUSTED_PROXIES is 0"] : []),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

// #567: a setting that starts the process but leaves a gap is written to the log at start.
describe("the check of the settings at start", () => {
  it("writes each warning of the settings as a warning line", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => {});
    checkSettingsOrStop();
    expect(warn).toHaveBeenCalledWith("TRUSTED_PROXIES is 0");
  });
});
