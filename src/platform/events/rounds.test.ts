import { describe, expect, it } from "vitest";
import type { EventBus } from "./index";
import { startRounds } from "./rounds";

// The loop of the worker (#74 review): a round whose events cannot be claimed still does its other work, such as due
// timers, so a failing claim never stops the timers.

describe("rounds of the worker", () => {
  it("fire the other work, such as timers, also when claiming events fails", async () => {
    const failing = {
      start: async () => {
        throw new Error("claim failed");
      },
      idle: async () => undefined,
    } as unknown as EventBus;
    let other = 0;
    const rounds = startRounds(failing, async () => {
      other += 1;
      return false;
    });
    await expect.poll(() => other, { timeout: 5_000 }).toBeGreaterThan(0);
    await rounds.stop();
  });
});
