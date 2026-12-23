// The queue of releases on GitHub (.github/workflows/release.yml, release-queue.yml). Only the newest commit of main is
// released: an older run stops as soon as main has moved on, instead of holding the group "release" for a newer one.
// It runs with Node alone, before `npm ci`, so it imports nothing outside Node.
//
//   node scripts/release-queue.ts wait-ci       wait until CI of GITHUB_SHA passed, or main moved on
//   node scripts/release-queue.ts superseded    say whether main moved on from GITHUB_SHA
//   node scripts/release-queue.ts cancel-stale  cancel releases of older commits that wait for approval
//
// The first two write `superseded=true|false` to GITHUB_OUTPUT; the next jobs skip the release when it is true.
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * How long a release waits for CI of its commit. CI of main runs one commit after the other (group `ci-<ref>` in
 * ci.yml), so a commit can wait for 2 or 3 runs of about 15 minutes before its own starts.
 */
export const CI_WAIT_MINUTES = 120;
/** Time between two looks at CI. */
export const PAUSE_MS = 30_000;
/**
 * Failed calls to GitHub in a row before the wait stops. GitHub answers 502 and 503 now and then: one such answer
 * stopped the release of 10966a6 after 20 minutes of waiting (run 51107949648).
 */
export const MAX_FAILED_CALLS = 10;
/** The states of a run that GitHub has not finished yet. */
const UNFINISHED = new Set(["requested", "queued", "pending", "waiting", "in_progress"]);

export interface Run {
  id: number;
  status: string;
  conclusion: string | null;
  head_sha: string;
  event: string;
}

/** The pull request that was merged as a commit of main: its head and the commit of main before the merge. */
export interface Merge {
  head: string;
  parent: string;
}

/** The calls to GitHub that the queue needs. */
export interface GitHub {
  /** The newest run of ci.yml for a push of this commit, or undefined while there is none. */
  ciRun(sha: string): Promise<Run | undefined>;
  /** The commit at the top of main now. */
  mainHead(): Promise<string>;
  /** Runs of release.yml that wait for the approval in the environment production. */
  waitingReleases(): Promise<Run[]>;
  cancel(runId: number): Promise<void>;
  /** The merged pull request of a commit of main, or undefined when the commit came without one. */
  merge(sha: string): Promise<Merge | undefined>;
  /** The newest run of ci.yml for a pull request whose head is this commit. */
  pullCiRun(head: string): Promise<Run | undefined>;
  /** The newest run of ci.yml in the merge queue (event merge_group) on exactly this commit. */
  queueCiRun(sha: string): Promise<Run | undefined>;
  /** The SHA of the tree (the files) of a commit. */
  tree(sha: string): Promise<string>;
  /** Whether `ancestor` is in the history of `sha` (or is `sha`). */
  contains(sha: string, ancestor: string): Promise<boolean>;
}

/** What the release does after one look at CI and at main. */
export type Verdict = { kind: "passed" } | { kind: "superseded"; head: string } | { kind: "failed"; state: string } | { kind: "wait"; state: string };

/**
 * The verdict for a release of `sha`. A newer main wins over everything, also over a passed or cancelled CI: the release
 * of the newer commit runs anyway, and CI of main cancels a waiting run when a newer commit comes.
 */
export function verdict(sha: string, head: string, run: Run | undefined): Verdict {
  if (head !== sha) return { kind: "superseded", head };
  if (!run) return { kind: "wait", state: "not started" };
  if (UNFINISHED.has(run.status)) return { kind: "wait", state: run.status };
  if (run.status === "completed" && run.conclusion === "success") return { kind: "passed" };
  return { kind: "failed", state: `${run.status} ${run.conclusion ?? ""}`.trim() };
}

/** Errors that end the wait and stop the release. */
export class ReleaseQueueError extends Error {}

/**
 * Whether CI of the merged pull request already checked the files of `sha`, so the release need not wait for CI of
 * main (about 30 minutes): the head of the pull request has the same tree as `sha`, it contains the commit of main
 * before the merge (so the merge that CI of the pull request tested had these same files), and its newest CI passed.
 * With the merge queue, main moves to the very commit that the queue tested, so a passed run of the queue (event
 * merge_group) on `sha` itself is enough. Any doubt, also an error of GitHub, answers false, and the release waits for
 * CI of main as before.
 */
export async function checkedBeforeMerge(github: GitHub, sha: string, log: (line: string) => void): Promise<boolean> {
  try {
    const queued = await github.queueCiRun(sha);
    if (queued?.status === "completed" && queued.conclusion === "success") {
      log(`CI run ${queued.id} of the merge queue passed on ${sha} itself. The release does not wait for CI of main.`);
      return true;
    }
    const merge = await github.merge(sha);
    if (!merge) return false;
    const [mainTree, headTree, upToDate, run] = await Promise.all([github.tree(sha), github.tree(merge.head), github.contains(merge.head, merge.parent), github.pullCiRun(merge.head)]);
    if (mainTree !== headTree || !upToDate) return false;
    if (run?.status !== "completed" || run.conclusion !== "success") return false;
    log(`CI run ${run.id} of the pull request passed on ${merge.head}, which has the same files as ${sha}. The release does not wait for CI of main.`);
    return true;
  } catch (error) {
    log(`Could not compare ${sha} with its pull request (${error instanceof Error ? error.message : String(error)}). Waiting for CI of main.`);
    return false;
  }
}

interface WaitOptions {
  sha: string;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  waitMs?: number;
}

/**
 * Waits until CI of `sha` passed ("passed") or main moved on ("superseded"). Throws ReleaseQueueError when CI ends
 * in any other way, when it does not end within CI_WAIT_MINUTES, or when GitHub fails MAX_FAILED_CALLS times in a row.
 */
export async function waitForCi(github: GitHub, options: WaitOptions): Promise<"passed" | "superseded"> {
  const { sha, log, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), now = Date.now, waitMs = CI_WAIT_MINUTES * 60_000 } = options;
  const end = now() + waitMs;
  let failedCalls = 0;
  let lastState = "";
  // Checked once: a newer main still wins below, so the shortcut never releases an old commit.
  const checked = await checkedBeforeMerge(github, sha, log);
  for (;;) {
    let next: Verdict | undefined;
    try {
      const [head, run] = await Promise.all([github.mainHead(), github.ciRun(sha)]);
      failedCalls = 0;
      next = verdict(sha, head, run);
      if (checked && next.kind !== "superseded") next = { kind: "passed" };
    } catch (error) {
      failedCalls += 1;
      log(`GitHub did not answer (${failedCalls} of ${MAX_FAILED_CALLS}): ${error instanceof Error ? error.message : String(error)}`);
      if (failedCalls >= MAX_FAILED_CALLS) throw new ReleaseQueueError(`GitHub failed ${MAX_FAILED_CALLS} times in a row. The release stops.`, { cause: error });
    }
    if (next?.kind === "passed") {
      if (!checked) log(`CI passed on ${sha}.`);
      return "passed";
    }
    if (next?.kind === "superseded") {
      log(`main is at ${next.head} now, so ${sha} is not released. The release of the newer commit runs instead.`);
      return "superseded";
    }
    if (next?.kind === "failed") throw new ReleaseQueueError(`CI of ${sha} ended: ${next.state}. The release stops.`);
    if (next && next.state !== lastState) {
      log(`CI of ${sha}: ${next.state}. Waiting.`);
      lastState = next.state;
    }
    if (now() >= end) throw new ReleaseQueueError(`CI of ${sha} did not end within ${CI_WAIT_MINUTES} minutes. The release stops.`);
    await sleep(PAUSE_MS);
  }
}

/**
 * The releases to cancel: those of a merge (event push) of another commit than the top of main, waiting for approval.
 * A release started by hand may be a rollback (input `back`), which a merge must never cancel, so it stays.
 */
export function staleReleases(runs: Run[], head: string): Run[] {
  return runs.filter((run) => run.event === "push" && run.status === "waiting" && run.head_sha !== head);
}

/** Cancels the stale releases, so the release of the newest main does not wait behind them. Returns their ids. */
export async function cancelStale(github: GitHub, log: (line: string) => void): Promise<number[]> {
  const head = await github.mainHead();
  const stale = staleReleases(await github.waitingReleases(), head);
  for (const run of stale) {
    await github.cancel(run.id);
    log(`Cancelled release run ${run.id} of ${run.head_sha}: main is at ${head}.`);
  }
  if (!stale.length) log("No older release waits for approval.");
  return stale.map((run) => run.id);
}

/** The GitHub API with the token of the job. */
function gitHubApi(repository: string, token: string): GitHub {
  const call = async (path: string, method = "GET") => {
    const answer = await fetch(`https://api.github.com/repos/${repository}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    if (!answer.ok) throw new Error(`${method} ${path}: HTTP ${answer.status}`);
    return answer.status === 202 || answer.status === 204 ? undefined : ((await answer.json()) as unknown);
  };
  return {
    ciRun: async (sha) => ((await call(`/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=1`)) as { workflow_runs: Run[] }).workflow_runs[0],
    mainHead: async () => ((await call("/git/ref/heads/main")) as { object: { sha: string } }).object.sha,
    waitingReleases: async () => ((await call("/actions/workflows/release.yml/runs?status=waiting&per_page=100")) as { workflow_runs: Run[] }).workflow_runs,
    cancel: async (runId) => void (await call(`/actions/runs/${runId}/cancel`, "POST")),
    merge: async (sha) => {
      const pulls = (await call(`/commits/${sha}/pulls`)) as { merged_at: string | null; merge_commit_sha: string | null; head: { sha: string } }[];
      const pull = pulls.find((one) => one.merged_at && one.merge_commit_sha === sha);
      if (!pull) return undefined;
      const commit = (await call(`/git/commits/${sha}`)) as { parents: { sha: string }[] };
      return commit.parents[0] ? { head: pull.head.sha, parent: commit.parents[0].sha } : undefined;
    },
    queueCiRun: async (sha) => ((await call(`/actions/workflows/ci.yml/runs?head_sha=${sha}&event=merge_group&per_page=1`)) as { workflow_runs: Run[] }).workflow_runs[0],
    pullCiRun: async (head) => ((await call(`/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=1`)) as { workflow_runs: Run[] }).workflow_runs[0],
    tree: async (sha) => ((await call(`/git/commits/${sha}`)) as { tree: { sha: string } }).tree.sha,
    contains: async (sha, ancestor) => ["ahead", "identical"].includes(((await call(`/compare/${ancestor}...${sha}`)) as { status: string }).status),
  };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new ReleaseQueueError(`${name} is not set.`);
  return value;
}

function output(superseded: boolean) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `superseded=${superseded}\n`);
}

async function main(command: string | undefined) {
  const github = gitHubApi(required("GITHUB_REPOSITORY"), required("GH_TOKEN"));
  const log = (line: string) => console.log(line);
  if (command === "wait-ci") return output((await waitForCi(github, { sha: required("GITHUB_SHA"), log })) === "superseded");
  if (command === "superseded") {
    const sha = required("GITHUB_SHA");
    const head = await github.mainHead();
    log(head === sha ? `main is still at ${sha}.` : `main is at ${head} now, so ${sha} is not released.`);
    return output(head !== sha);
  }
  if (command === "cancel-stale") return void (await cancelStale(github, log));
  throw new ReleaseQueueError(`Unknown command ${command ?? "(none)"}. Use wait-ci, superseded or cancel-stale.`);
}

// Real paths, not a URL with a path: import.meta.url writes a space as %20 and follows links (/var is /private/var on
// a Mac), and the script would do nothing there.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")) {
  main(process.argv[2]).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
