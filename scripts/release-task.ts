// Answers of AWS that `npm run release` acts on. Kept apart so a test can give it AWS answers.

/** The answer of ECR when a repository has no image with the tag. Any other failure is not taken for a missing image. */
const MISSING_IMAGE = /ImageNotFoundException/;

/**
 * Whether the repository holds the image, false only when ECR says it does not. Any other failure (a denied or throttled
 * call, the network) is thrown: taken for a missing image, it would rebuild the image, or on `--back` say the commit has none.
 */
export function imageExists(describe: () => string): boolean {
  try {
    describe();
    return true;
  } catch (error) {
    const text = `${(error as { stderr?: unknown }).stderr ?? ""} ${error instanceof Error ? error.message : String(error)}`;
    if (MISSING_IMAGE.test(text)) return false;
    throw new Error("The image repository could not be read, so the release stops.", { cause: error });
  }
}

/** Tasks that the release starts carry this mark, so a second release sees that migrations still run. */
export const RELEASE_TASK_MARK = "prorab-release";
/** The answer of AWS when the release role may not make a call. */
const ACCESS_DENIED = /AccessDenied/;

/**
 * The release tasks that still run, or null when the release role may not list tasks yet: `ecs:ListTasks` came to the
 * role after the stack that runs online (infra/github.ts), and the release must not stop until the owner deploys it.
 * Any other failure is thrown.
 */
export function runningReleaseTasks(list: () => string, warn: (text: string) => void): string[] | null {
  try {
    return (JSON.parse(list()) as { taskArns: string[] }).taskArns;
  } catch (error) {
    const text = `${(error as { stderr?: unknown }).stderr ?? ""} ${error instanceof Error ? error.message : String(error)}`;
    if (!ACCESS_DENIED.test(text)) throw new Error("The running release tasks could not be read, so the release stops.", { cause: error });
    warn("The release role may not list tasks (ecs:ListTasks), so a release task that still runs is not looked for. Deploy the stack to add it.");
    return null;
  }
}
/**
 * How long a release waits for its migrations. The release job may run 60 minutes (.github/workflows/release.yml) and
 * the rest of a release takes about 20; a migration that runs longer is a fault to look at, not to wait for.
 */
export const MIGRATION_WAIT_MINUTES = 35;
/** How often the release asks whether the migrations stopped. */
export const MIGRATION_POLL_SECONDS = 15;

/** The last status of a task, as ECS describes it. */
export type TaskState = { lastStatus: string; exitCode?: number; stoppedReason?: string };
const STOPPED = "STOPPED";

/**
 * Waits until the task stops and returns its state. If it still runs after MIGRATION_WAIT_MINUTES, it throws and says
 * the task still runs: the next release must not start a second migration beside it (see runningReleaseTasks).
 */
export async function waitForStop(describe: () => TaskState, sleep: (ms: number) => Promise<void>, now: () => number = Date.now): Promise<TaskState> {
  const end = now() + MIGRATION_WAIT_MINUTES * 60_000;
  for (;;) {
    const state = describe();
    if (state.lastStatus === STOPPED) return state;
    if (now() >= end) {
      throw new Error(`The migrations still run after ${MIGRATION_WAIT_MINUTES} minutes. The old version keeps running. Wait until the release task stops (ECS, cluster, tab Tasks) before a new release.`);
    }
    await sleep(MIGRATION_POLL_SECONDS * 1000);
  }
}

/** The release task builds a fresh copy of the demo company after the migrations and the logins (PILOT-B11). */
export const DEMO_BUILD_COMMAND = ["npm", "run", "demo:build"] as const;

/**
 * Runs the build of the demo company and returns whether it succeeded. A failed build does not stop the release: it
 * is written to the log of the release task, demo:build has reported the error, and the old copy stays at `demo`.
 * `run` returns the exit code of the command, or null when it did not start.
 */
export function buildDemoCopy(run: () => number | null, warn: (text: string) => void): boolean {
  const status = run();
  if (status === 0) return true;
  warn(`The demo company was not built (exit code ${status ?? "none"}); the release goes on and the old copy stays at demo.`);
  return false;
}
