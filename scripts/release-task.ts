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
 * How long a release waits for its migrations. The release job may run 75 minutes (.github/workflows/release.yml), the
 * demo build waits DEMO_WAIT_MINUTES, and the rest of a release takes about 20; a migration that runs longer is a fault to look at, not to wait for.
 */
export const MIGRATION_WAIT_MINUTES = 35;
/** How often the release asks whether the migrations stopped. */
export const MIGRATION_POLL_SECONDS = 15;

/**
 * How long a release waits for the build of the demo company after the update. A build with a year of data takes about
 * 3.5 minutes on a laptop; the release task has less CPU. The release job may run 75 minutes in all.
 */
export const DEMO_WAIT_MINUTES = 15;

/** What a release task does, for the waits and their messages. */
export type TaskJob = { minutes: number; stillRuns: string };

/** The migrations: a migration that still runs blocks the next release (see runningReleaseTasks). */
export const MIGRATIONS: TaskJob = {
  minutes: MIGRATION_WAIT_MINUTES,
  stillRuns: `The migrations still run after ${MIGRATION_WAIT_MINUTES} minutes. The old version keeps running. Wait until the release task stops (ECS, cluster, tab Tasks) before a new release.`,
};

/** The build of the demo company, after the new version is online. */
export const DEMO_BUILD: TaskJob = {
  minutes: DEMO_WAIT_MINUTES,
  stillRuns: `The demo build still runs after ${DEMO_WAIT_MINUTES} minutes. The new version is online; the build goes on in the release task.`,
};

/** The last status of a task, as ECS describes it. */
export type TaskState = { lastStatus: string; exitCode?: number; stoppedReason?: string };
const STOPPED = "STOPPED";

/** A task that still runs after the wait of its job. Its message is the `stillRuns` text of the job. */
export class TaskStillRunsError extends Error {}

/**
 * Waits until the task stops and returns its state. If it still runs after the minutes of `job` (the migrations by
 * default), it throws TaskStillRunsError.
 */
export async function waitForStop(describe: () => TaskState, sleep: (ms: number) => Promise<void>, now: () => number = Date.now, job: TaskJob = MIGRATIONS): Promise<TaskState> {
  const end = now() + job.minutes * 60_000;
  for (;;) {
    const state = describe();
    if (state.lastStatus === STOPPED) return state;
    if (now() >= end) throw new TaskStillRunsError(job.stillRuns);
    await sleep(MIGRATION_POLL_SECONDS * 1000);
  }
}

/**
 * The release builds a fresh copy of the demo company (PILOT-B11) in its own release task, after the update of the
 * services: the worker of the old version is gone then, so it cannot run the events of the copy in build (#631).
 */
export const DEMO_BUILD_COMMAND = ["npm", "run", "demo:build"] as const;

/**
 * The line that a release writes about the demo build. A failed build does not stop the release, as the new version is
 * already online and the old copy stays at `demo`. On GitHub the line is an error annotation, so the run page shows
 * the failure (`::error` is the syntax of GitHub Actions; elsewhere it is plain text).
 */
export function demoBuildReport(result: TaskState | TaskStillRunsError): { built: boolean; line: string } {
  if (result instanceof TaskStillRunsError) return { built: false, line: `::error title=Demo company::${result.message}` };
  if (result.exitCode === 0) return { built: true, line: "The demo company is built at demo." };
  return {
    built: false,
    line: `::error title=Demo company::The demo company was not built (exit code ${result.exitCode ?? "none"}${result.stoppedReason ? `: ${result.stoppedReason}` : ""}). The new version is online and the old copy stays at demo. See the Release log group in CloudWatch, then run npm run demo:build in the release task (docs/operations.md).`,
  };
}
