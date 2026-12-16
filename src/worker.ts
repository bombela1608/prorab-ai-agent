// Background process: events, timers and AI from later stories. Started with `npm run worker`.
import { loadConfig, ConfigError } from "@/platform/config";
import { log } from "@/platform/log";

/** Pause between two rounds when there was nothing to do. */
export const IDLE_PAUSE_MS = 1_000;

/** Longest wait for the running round after SIGTERM. See MVP-B1. */
export const STOP_GRACE_MS = 30_000;

/** Work of one round. Empty until MVP-B5 delivers events. */
async function round(): Promise<void> {}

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

  log.info("Worker started");
  while (!stopping) {
    await round();
    if (stopping) break;
    await new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, IDLE_PAUSE_MS);
    });
  }
  log.info("Worker stopped");
}

void main();
