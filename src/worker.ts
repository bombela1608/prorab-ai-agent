// Background process: events, timers and AI from later stories. Started with `npm run worker`.
import { clean } from "@/platform/cleaning";
import { loadConfig, ConfigError } from "@/platform/config";
import { eventBus } from "@/platform/events";
import type { PostgresEventBus } from "@/platform/events/postgres";
import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import { fireDueTimers } from "@/platform/transitions/timers";
import { registerConversationHandlers } from "@/modules/conversations";
import { deleteOldConversations } from "@/modules/conversations/retention";
import { deleteUnkeptFiles } from "@/modules/files";
import { registerFinanceHandlers } from "@/modules/finance";
import { sendAccountMessages } from "@/modules/identity/send-messages";
import { registerScheduleHandlers } from "@/modules/schedule";
import { registerTeamHandlers } from "@/modules/team";

/** Pause between two rounds when there was nothing to do. */
export const IDLE_PAUSE_MS = 1_000;

/** Longest wait for the running round after SIGTERM. See MVP-B1. */
export const STOP_GRACE_MS = 30_000;

/** How often the age of the oldest waiting event is written to the log. MVP-I5 makes an alarm from it. */
export const QUEUE_REPORT_MS = 60_000;

/** How often expired rows, handled events, finished timers and unkept files are deleted. */
export const CLEANING_MS = 60 * 60_000;

let lastReport = 0;
let lastCleaning = 0;

/** Work of one round: waiting events, due timers, emails to logins, and now and then the report and the cleaning. Returns true if it did something. */
async function round(): Promise<boolean> {
  const now = new Date();
  const bus = eventBus();
  const delivered = await bus.deliver(now);
  const fired = await fireDueTimers(now);
  const mailed = await sendAccountMessages(now);
  if (now.getTime() - lastReport >= QUEUE_REPORT_MS && "oldestWaitingMs" in bus) {
    lastReport = now.getTime();
    // 0 when nothing waits: the alarm of infra/stack.ts reads a missing value as a stopped worker.
    log.info("Event queue", { oldestWaitingMs: (await (bus as PostgresEventBus).oldestWaitingMs(now)) ?? 0 });
  }
  if (now.getTime() - lastCleaning >= CLEANING_MS) {
    lastCleaning = now.getTime();
    log.info("Cleaning done", { ...(await clean(now)), files: await deleteUnkeptFiles(now), conversations: await deleteOldConversations(now) });
  }
  return delivered + fired + mailed > 0;
}

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used, as in CI and online.
  }
  try {
    loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  let stopping = false;
  let wake: (() => void) | undefined;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("Worker stops", { signal });
    wake?.();
    // If the round does not finish in time, the process ends anyway.
    setTimeout(() => {
      log.error("Worker did not stop in time");
      process.exit(1);
    }, STOP_GRACE_MS).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));

  registerTeamHandlers(eventBus());
  registerScheduleHandlers(eventBus());
  registerFinanceHandlers(eventBus());
  registerConversationHandlers(eventBus());
  log.info("Worker started");
  while (!stopping) {
    let busy = false;
    try {
      busy = await round();
    } catch (error) {
      // A failed round, such as a lost database connection, is tried again after the pause.
      log.error("Worker round failed", errorFields(error));
      errorReporter().report(error);
    }
    if (stopping) break;
    // With work done, the next round starts at once; otherwise the worker waits a second.
    if (busy) continue;
    await new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, IDLE_PAUSE_MS);
    });
  }
  log.info("Worker stopped");
}

void main();
