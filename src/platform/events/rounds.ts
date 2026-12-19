import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import type { EventBus, JobGroup } from "./index";

/** Pause between two rounds when there was nothing to do. It is the safety net when a wake message is lost. */
export const IDLE_PAUSE_MS = 1_000;

export interface Rounds {
  /** Ends the pause, so the next round starts at once. A new event calls it. */
  wake(): void;
  /** Starts no new round and no new job, and resolves when the running jobs have ended. */
  stop(): Promise<void>;
}

/**
 * The loop of the worker. Each round starts waiting events in the free places of their groups, without waiting for
 * them, and then does `other` work, such as due timers. So a slow job never delays a timer.
 * `other` returns true if it did something. After a round without work the loop pauses IDLE_PAUSE_MS or until a wake.
 * A job that ends starts a short round: only its group takes the next event, and `other` waits for its turn, at most
 * IDLE_PAUSE_MS after its last run. So a busy queue costs one claim per finished job, not a full round (#148).
 * A failed part of a round is logged and reported, the other part still runs, and the next round tries again. `clock` gives the time of each round.
 */
export function startRounds(bus: EventBus, other: (now: Date) => Promise<boolean>, clock: () => Date = () => new Date()): Rounds {
  let stopping = false;
  // Set by a wake during a round, so the round after it is a full one and does not pause.
  let woken = false;
  // Groups with a place freed by a finished job since the last round.
  const freed = new Set<JobGroup>();
  let lastOther = Number.NEGATIVE_INFINITY;
  let endPause: (() => void) | undefined;

  const wake = () => {
    woken = true;
    endPause?.();
  };

  const finished = (group: JobGroup) => {
    freed.add(group);
    endPause?.();
  };

  const done = (async () => {
    while (!stopping) {
      let busy = false;
      const full = woken || freed.size === 0;
      const groups = full ? undefined : [...freed];
      woken = false;
      freed.clear();
      const now = clock();
      const parts: (() => Promise<boolean>)[] = [() => bus.start(now, { onFinished: finished, groups }).then((started) => started > 0)];
      // The other work runs in every full round, and in a short round once its pause is over, so timers never wait long.
      if (full || Date.now() - lastOther >= IDLE_PAUSE_MS) {
        parts.push(async () => {
          lastOther = Date.now();
          return other(now);
        });
      }
      // Events and the other work fail apart: a failing claim of events never stops the timers, nor the other way.
      // A failed part, such as a lost database connection, is tried again in the next round, after the pause.
      for (const part of parts) {
        try {
          if (await part()) busy = true;
        } catch (error) {
          log.error("Worker round failed", errorFields(error));
          errorReporter().report(error);
        }
      }
      if (stopping) break;
      // After a short round the group took what it could; more comes with the next finished job or wake.
      if ((full && busy) || woken || freed.size > 0) continue;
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
