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
 * How long a release waits for its migrations. The release job may run 90 minutes (.github/workflows/release.yml), the
 * demo build waits DEMO_WAIT_MINUTES, and the rest of a release takes about 20; a migration that runs longer is a fault to look at, not to wait for.
 */
export const MIGRATION_WAIT_MINUTES = 35;
/** How often the release asks whether the migrations stopped. */
export const MIGRATION_POLL_SECONDS = 15;

/**
 * How long a release waits, before its migrations, for the demo build of the release before it. A build with a year of
 * data takes about 3.5 minutes on a laptop and about 9 in the release task (run 51215819201).
 */
export const DEMO_WAIT_MINUTES = 15;

/** What a release task does, for the waits and their messages. */
export type TaskJob = { minutes: number; stillRuns: string };

/** The migrations: a migration that still runs blocks the next release (see runningReleaseTasks). */
export const MIGRATIONS: TaskJob = {
  minutes: MIGRATION_WAIT_MINUTES,
  stillRuns: `The migrations still run after ${MIGRATION_WAIT_MINUTES} minutes. The old version keeps running. Wait until the release task stops (ECS, cluster, tab Tasks) before a new release.`,
};

/**
 * The demo build of the release before: the release does not wait for its own build, so the next one waits for it
 * before its migrations. Then no migration runs beside a build, and no build of an older version runs beside a newer worker.
 */
export const DEMO_BUILD: TaskJob = {
  minutes: DEMO_WAIT_MINUTES,
  stillRuns: `The demo build of the release before still runs after ${DEMO_WAIT_MINUTES} minutes. Nothing changed online. It may have waited for the nightly build first (DEMO_BUILD_LOCK, about 9 minutes), then built its own copy (about 9 more). Wait until that release task stops (ECS, cluster, tab Tasks; its log says when it waited), then release again.`,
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
 * The release task of a demo build carries this mark instead of RELEASE_TASK_MARK: the next release waits for it
 * (waitForDemoBuilds) instead of refusing to start.
 */
export const DEMO_TASK_MARK = "prorab-demo";

/**
 * Waits until the demo builds that still run have stopped: the release does not wait for its own build, so a release
 * soon after another one waits here, before its migrations. Throws TaskStillRunsError after DEMO_WAIT_MINUTES. Returns
 * whether the release role could list the tasks: when it may not (ecs:ListTasks, infra/github.ts), it cannot wait for
 * a build either, so the release builds its demo the old way (demoBuildMode).
 */
export async function waitForDemoBuilds(
  list: () => string,
  describe: (task: string) => TaskState,
  sleep: (ms: number) => Promise<void>,
  warn: (text: string) => void,
  now: () => number = Date.now,
): Promise<boolean> {
  const tasks = runningReleaseTasks(list, warn);
  if (tasks === null) return false;
  for (const task of tasks) {
    console.log(`The demo build of the release before still runs (${task}); waiting for it before the migrations…`);
    await waitForStop(() => describe(task), sleep, now, DEMO_BUILD);
  }
  return true;
}

/**
 * How the release builds its demo copy. `background`: it starts the build and ends, and the next release waits for it
 * before its migrations. `wait`: it waits for the build in the release job, as before #709. Only a release that can
 * list tasks can be waited for, so without ecs:ListTasks it is always `wait`: then no migration of a quick next release
 * can run beside a build.
 */
export type DemoBuildMode = "background" | "wait";

export function demoBuildMode(canListTasks: boolean): DemoBuildMode {
  return canListTasks ? "background" : "wait";
}

/** The line in the log and the summary that says which mode the release uses. */
export function demoBuildModeLine(mode: DemoBuildMode): string {
  return mode === "background"
    ? "Demo build: in the background. The release role can list tasks, so the next release waits for this build before its migrations."
    : "Demo build: in the release job, which waits for it. The release role may not list tasks (ecs:ListTasks), so a next release could not wait for a build in the background. Adding ecs:ListTasks to the release role (deploy ProrabGitHub, infra/github.ts; owner's approval) switches releases to the background build, about 9 minutes shorter.";
}

/** The demo build when the release job waits for it (mode `wait`). */
export const DEMO_BUILD_IN_JOB: TaskJob = {
  minutes: DEMO_WAIT_MINUTES,
  stillRuns: `The demo build still runs after ${DEMO_WAIT_MINUTES} minutes. The new version is online; the build goes on in the release task.`,
};

/**
 * The line that a release writes about a demo build that it waited for. A failed build does not stop the release, as
 * the new version is already online and the old copy stays at `demo`. On GitHub the line is an error annotation, so the
 * run page shows the failure (`::error` is the syntax of GitHub Actions; elsewhere it is plain text).
 */
export function demoBuildReport(result: TaskState | TaskStillRunsError): { built: boolean; line: string } {
  if (result instanceof TaskStillRunsError) return { built: false, line: `::error title=Demo company::${result.message}` };
  if (result.exitCode === 0) return { built: true, line: "The demo company is built at demo." };
  return {
    built: false,
    line: `::error title=Demo company::The demo company was not built (exit code ${result.exitCode ?? "none"}${result.stoppedReason ? `: ${result.stoppedReason}` : ""}). The new version is online and the old copy stays at demo. See the Release log group in CloudWatch, then run npm run demo:build in the release task (docs/operations.md).`,
  };
}

/**
 * The line that a release writes when it has started the demo build. The release does not wait for it: the new version
 * is online and checked, and the copy at `demo` serves until the new copy is complete (src/modules/demo/copies.ts).
 */
export function demoBuildStarted(task: string): string {
  return `The demo company is being built in the release task ${task}; the release does not wait for it. The copy at demo serves until the new one is complete. A failed build is in the Release log group in CloudWatch, the copy at demo stays, and the worker builds a new one the next night.`;
}
