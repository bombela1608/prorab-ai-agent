// Background process: events, timers and AI from later stories. Started with `npm run worker`.
import { clean } from "@/platform/cleaning";
import { loadConfig, ConfigError } from "@/platform/config";
import { emailSender } from "@/platform/email";
import { eventBus, separateEventBus, type EventBus } from "@/platform/events";
import type { PostgresEventBus } from "@/platform/events/postgres";
import { startRounds } from "@/platform/events/rounds";
import { listenForEvents } from "@/platform/events/wake";
import { errorFields, log } from "@/platform/log";
import { liveUpdates } from "@/platform/live";
import { fireDueTimers } from "@/platform/transitions/timers";
import { deleteOldConversations } from "@/modules/conversations/retention";
import { deleteUnkeptFiles } from "@/modules/files";
import { closeStuckImports } from "@/modules/crm/import/job";
import { sendAccountMessages } from "@/modules/identity/send-messages";
import { deleteOldNotifications, sendNotificationEmails } from "@/modules/notifications";
import { sendCustomerMessages } from "@/modules/messages";
import { registerHandlers } from "@/handlers";
import { renewDemoCompanyIfDue, runningRenewal } from "@/modules/demo";

/** Longest wait for the running round and jobs after SIGTERM. See MVP-B1. */
export const STOP_GRACE_MS = 30_000;

/** How often the age of the oldest waiting event is written to the log. MVP-I5 makes an alarm from it. */
export const QUEUE_REPORT_MS = 60_000;

/** How often expired rows, handled events, finished timers and unkept files are deleted. */
export const CLEANING_MS = 60 * 60_000;

/**
 * How often the emails of notices are sent. Each round reads every company, so it does not run every round; the
 * earliest email, conversation_waiting, waits 5 minutes anyway.
 */
export const NOTIFICATION_EMAILS_MS = 30_000;

/**
 * How often the worker asks whether the demo company of the night is due (PILOT-B11). The question is one update by
 * the address, and the copy may start up to this late after 03:00.
 */
export const DEMO_CHECK_MS = 60_000;

/** The event bus of a build of the demo company: one of its own with every handler, or the one fake bus in tests. */
function demoBuildBus(): EventBus {
  const own = separateEventBus();
  if (!own) return eventBus();
  registerHandlers(own);
  return own;
}

let lastReport = 0;
let lastDemoCheck = 0;
let lastCleaning = 0;
let lastNotificationEmails = 0;

/**
 * Work of one round besides events: due timers, emails to logins, and now and then the emails of notices, the report
 * and the cleaning.
 * Returns true if it did something. Events run in their groups, see startRounds.
 */
async function otherWork(now: Date): Promise<boolean> {
  const bus = eventBus();
  const fired = await fireDueTimers(now);
  let mailed = await sendAccountMessages(now);
  if (now.getTime() - lastNotificationEmails >= NOTIFICATION_EMAILS_MS) {
    lastNotificationEmails = now.getTime();
    mailed += await sendNotificationEmails(now);
    // Messages to customers go in the same rhythm: each round reads every company too (PILOT-B8).
    mailed += await sendCustomerMessages(now);
  }
  if (now.getTime() - lastReport >= QUEUE_REPORT_MS && "oldestWaitingMs" in bus) {
    lastReport = now.getTime();
    // 0 when nothing waits: the alarm of infra/stack.ts reads a missing value as a stopped worker.
    log.info("Event queue", { oldestWaitingMs: (await (bus as PostgresEventBus).oldestWaitingMs(now)) ?? 0 });
  }
  if (now.getTime() - lastCleaning >= CLEANING_MS) {
    lastCleaning = now.getTime();
    log.info("Cleaning done", { ...(await clean(now)), files: await deleteUnkeptFiles(now), conversations: await deleteOldConversations(now), notifications: await deleteOldNotifications(now), imports: await closeStuckImports(now) });
  }
  if (now.getTime() - lastDemoCheck >= DEMO_CHECK_MS) {
    lastDemoCheck = now.getTime();
    // The build runs beside the rounds, on a bus of its own with the same handlers; the round does not wait for it.
    await renewDemoCompanyIfDue(now, demoBuildBus);
  }
  return fired + mailed > 0;
}

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used, as in CI and online.
  }
  try {
    loadConfig(process.env, "worker");
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  registerHandlers(eventBus());
  const rounds = startRounds(eventBus(), otherWork);

  // Without the wake messages the worker still reads the table every IDLE_PAUSE_MS.
  const listening = listenForEvents(liveUpdates(), rounds.wake).catch((error: unknown) => {
    log.warn("The worker does not listen for new events", errorFields(error));
    return undefined;
  });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("Worker stops", { signal });
    // If the round and the running jobs do not finish in time, the process ends anyway.
    setTimeout(() => {
      log.error("Worker did not stop in time");
      process.exit(1);
    }, STOP_GRACE_MS).unref();
    await rounds.stop();
    // A build stopped in the middle leaves a copy that the next build moves to an old address; waiting is still better.
    await runningRenewal();
    await (await listening)?.();
    await liveUpdates()
      .close()
      .catch((error: unknown) => log.warn("Live updates did not close", errorFields(error)));
    // Open connections of the email pool would keep the process alive after the stop.
    await emailSender()
      .close()
      .catch((error: unknown) => log.warn("The email sender did not close", errorFields(error)));
    log.info("Worker stopped");
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
  // Only now: whoever waits for this line may stop the worker at once, and SIGTERM must find its handler.
  log.info("Worker started");
}

void main();
