import { describe, expect, it } from "vitest";
import type { EventBus, JobGroup, StartOptions } from "./index";
import { IDLE_PAUSE_MS, startRounds } from "./rounds";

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

// #148: every finished job used to start a full round: claims of all groups, timers and emails.
describe("a finished job", () => {
  it("lets only its own group take the next event, and leaves the other work to its turn", async () => {
    const starts: (readonly JobGroup[] | undefined)[] = [];
    let finished: ((group: JobGroup) => void) | undefined;
    const bus = {
      start: async (_now: Date, options: StartOptions = {}) => {
        starts.push(options.groups);
        finished = options.onFinished;
        return 0;
      },
      idle: async () => undefined,
    } as unknown as EventBus;
    let other = 0;
    const rounds = startRounds(bus, async () => {
      other += 1;
      return false;
    });
    try {
      await expect.poll(() => other).toBe(1);
      for (let index = 0; index < 3; index += 1) {
        finished!("knowledge");
        await expect.poll(() => starts.length).toBe(index + 2);
      }
      expect(starts.slice(1)).toEqual([["knowledge"], ["knowledge"], ["knowledge"]]);
      expect(other).toBe(1);
      // Jobs that keep ending never starve the timers: the other work still runs after its pause.
      const until = Date.now() + 2.5 * IDLE_PAUSE_MS;
      while (Date.now() < until) {
        finished!("ai");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(other).toBeGreaterThanOrEqual(2);
    } finally {
      await rounds.stop();
    }
  });
});
