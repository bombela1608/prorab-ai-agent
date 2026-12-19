import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import type { EventBus } from "./index";

/** Pause between two rounds when there was nothing to do. It is the safety net when a wake message is lost. */
export const IDLE_PAUSE_MS = 1_000;

export interface Rounds {
  /** Ends the pause, so the next round starts at once. A new event and a finished job call it. */
  wake(): void;
  /** Starts no new round and no new job, and resolves when the running jobs have ended. */
  stop(): Promise<void>;
}

/**
 * The loop of the worker. Each round starts waiting events in the free places of their groups, without waiting for
 * them, and then does `other` work, such as due timers. So a slow job never delays a timer.
 * `other` returns true if it did something. After a round without work the loop pauses IDLE_PAUSE_MS or until a wake.
 * A failed part of a round is logged and reported, the other part still runs, and the next round tries again. `clock` gives the time of each round.
 */
export function startRounds(bus: EventBus, other: (now: Date) => Promise<boolean>, clock: () => Date = () => new Date()): Rounds {
  let stopping = false;
  // Set by a wake during a round, so the round after it does not pause.
  let woken = false;
  let endPause: (() => void) | undefined;

  const wake = () => {
    woken = true;
    endPause?.();
  };

  const done = (async () => {
    while (!stopping) {
      let busy = false;
      woken = false;
      const now = clock();
      // Events and the other work fail apart: a failing claim of events never stops the timers, nor the other way.
      // A failed part, such as a lost database connection, is tried again in the next round, after the pause.
      for (const part of [() => bus.start(now, { onFinished: wake }).then((started) => started > 0), () => other(now)]) {
        try {
          if (await part()) busy = true;
        } catch (error) {
          log.error("Worker round failed", errorFields(error));
          errorReporter().report(error);
        }
      }
      if (stopping) break;
      if (busy || woken) continue;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, IDLE_PAUSE_MS);
        endPause = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      endPause = undefined;
    }
    await bus.idle();
  })();

  return {
    wake,
    stop() {
      stopping = true;
      endPause?.();
      return done;
    },
  };
}
