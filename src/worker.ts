// Background process: events, timers and AI from later stories. Started with `npm run worker`.
import { clean } from "@/platform/cleaning";
import { loadConfig, ConfigError } from "@/platform/config";
import { emailSender } from "@/platform/email";
import { eventBus } from "@/platform/events";
import type { PostgresEventBus } from "@/platform/events/postgres";
import { startRounds } from "@/platform/events/rounds";
import { listenForEvents } from "@/platform/events/wake";
import { errorFields, log } from "@/platform/log";
import { liveUpdates } from "@/platform/live";
import { fireDueTimers } from "@/platform/transitions/timers";
import { registerConversationHandlers } from "@/modules/conversations";
import { deleteOldConversations } from "@/modules/conversations/retention";
import { deleteUnkeptFiles, registerFileHandlers } from "@/modules/files";
import { registerFinanceHandlers } from "@/modules/finance";
import { registerQuoteHandlers } from "@/modules/quotes/sending";
import { closeStuckImports, registerImportHandlers } from "@/modules/crm/import/job";
import { registerKnowledgeHandlers } from "@/modules/knowledge/processing";
import { sendAccountMessages } from "@/modules/identity/send-messages";
import { deleteOldNotifications, registerNotificationHandlers, sendNotificationEmails } from "@/modules/notifications";
import { registerScheduleHandlers } from "@/modules/schedule";
import { registerTeamHandlers } from "@/modules/team";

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

let lastReport = 0;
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

  registerTeamHandlers(eventBus());
  registerScheduleHandlers(eventBus());
  registerFinanceHandlers(eventBus());
  registerQuoteHandlers(eventBus());
  registerFileHandlers(eventBus());
  registerConversationHandlers(eventBus());
  registerKnowledgeHandlers(eventBus());
  registerImportHandlers(eventBus());
  registerNotificationHandlers(eventBus());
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
