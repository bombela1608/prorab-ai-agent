import { describe, expect, it } from "vitest";
import {
  CI_WAIT_MINUTES,
  cancelStale,
  checkedBeforeMerge,
  type GitHub,
  type Merge,
  MAX_FAILED_CALLS,
  PAUSE_MS,
  ReleaseQueueError,
  type Run,
  staleReleases,
  verdict,
  waitForCi,
} from "../scripts/release-queue";

// The queue of releases on GitHub: only the newest main is released, and a slow or flaky GitHub does not stop a release.

const SHA = "a".repeat(40);
const NEWER = "b".repeat(40);
const run = (status: string, conclusion: string | null = null, extra: Partial<Run> = {}): Run => ({
  id: 1,
  status,
  conclusion,
  head_sha: SHA,
  event: "push",
  ...extra,
});

/** A GitHub whose answers come one after the other from the lists; the last answer repeats. */
function gitHub(answers: {
  ci?: (Run | undefined | Error)[];
  heads?: (string | Error)[];
  waiting?: Run[];
  /** The merged pull request: its head, the trees of the commits, whether the head contains main before, its CI. */
  pull?: { merge: Merge | undefined | Error; trees: Record<string, string>; upToDate: boolean; ci: Run | undefined };
  /** The run of the merge queue on the commit of main. */
  queue?: Run | undefined | Error;
}) {
  const cancelled: number[] = [];
  const next = <T>(list: T[] | undefined, fallback: T): T => (list && list.length > 1 ? list.shift()! : (list?.[0] ?? fallback));
  const answer = <T>(value: T | Error) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value));
  const github: GitHub = {
    ciRun: () => answer(next(answers.ci, undefined)),
    mainHead: () => answer(next(answers.heads, SHA)),
    waitingReleases: () => Promise.resolve(answers.waiting ?? []),
    cancel: (id) => {
      cancelled.push(id);
      return Promise.resolve();
    },
    merge: () => answer(answers.pull ? answers.pull.merge : undefined),
    tree: (sha) => Promise.resolve(answers.pull?.trees[sha] ?? `tree of ${sha}`),
    contains: () => Promise.resolve(answers.pull?.upToDate ?? false),
    pullCiRun: () => Promise.resolve(answers.pull?.ci),
    queueCiRun: () => answer(answers.queue),
  };
  return { github, cancelled };
}

/** A clock that moves by PAUSE_MS with each pause, so a wait of hours takes no time. */
function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
    minutes: () => time / 60_000,
  };
}

describe("waiting for CI", () => {
  it("keeps waiting while CI of the commit has not started, is queued behind other runs or runs", async () => {
    const { github } = gitHub({
      ci: [undefined, run("queued"), run("pending"), run("in_progress"), run("completed", "success")],
    });
    const time = clock();
    expect(await waitForCi(github, { sha: SHA, log: () => {}, ...time })).toBe("passed");
    expect(time.minutes()).toBe((4 * PAUSE_MS) / 60_000);
  });

  it("waits longer than the old 40 minutes for a CI that is queued (release run 51107949648)", async () => {
    const queued = Array.from({ length: 100 }, () => run("queued"));
    const { github } = gitHub({ ci: [...queued, run("completed", "success")] });
    const time = clock();
    expect(await waitForCi(github, { sha: SHA, log: () => {}, ...time })).toBe("passed");
    expect(time.minutes()).toBeGreaterThan(40);
  });

  it("goes on after GitHub fails a few times in a row, as one 503 stopped run 51107949648", async () => {
    const lines: string[] = [];
    const failure = new Error("GET /actions/workflows/ci.yml/runs: HTTP 503");
    const { github } = gitHub({
      ci: [run("in_progress"), failure, failure, failure, run("completed", "success")],
    });
    expect(
      await waitForCi(github, {
        sha: SHA,
        log: (line) => lines.push(line),
        ...clock(),
      }),
    ).toBe("passed");
    expect(lines.filter((line) => line.includes("HTTP 503"))).toHaveLength(3);
  });

  it("stops when GitHub fails every time", async () => {
    const { github } = gitHub({ ci: [new Error("HTTP 503")] });
    await expect(waitForCi(github, { sha: SHA, log: () => {}, ...clock() })).rejects.toThrow(`GitHub failed ${MAX_FAILED_CALLS} times in a row`);
  });

  it("stops only when CI fails or is cancelled", async () => {
    for (const conclusion of ["failure", "cancelled", "timed_out"]) {
      const { github } = gitHub({
        ci: [run("in_progress"), run("completed", conclusion)],
      });
      const failure = await waitForCi(github, {
        sha: SHA,
        log: () => {},
        ...clock(),
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ReleaseQueueError);
      expect((failure as Error).message).toBe(`CI of ${SHA} ended: completed ${conclusion}. The release stops.`);
    }
  });

  it("stops after CI_WAIT_MINUTES when CI never ends", async () => {
    const { github } = gitHub({ ci: [run("queued")] });
    const time = clock();
    await expect(waitForCi(github, { sha: SHA, log: () => {}, ...time })).rejects.toThrow(`did not end within ${CI_WAIT_MINUTES} minutes`);
    expect(time.minutes()).toBe(CI_WAIT_MINUTES);
  });

  it("stops without a release when main moved on, also when CI of the old commit was cancelled for the newer one", async () => {
    const { github } = gitHub({
      ci: [run("queued"), run("completed", "cancelled")],
      heads: [SHA, NEWER],
    });
    expect(await waitForCi(github, { sha: SHA, log: () => {}, ...clock() })).toBe("superseded");
  });
});

describe("the verdict", () => {
  it("lets a newer main win over a passed CI", () => {
    expect(verdict(SHA, NEWER, run("completed", "success"))).toEqual({
      kind: "superseded",
      head: NEWER,
    });
    expect(verdict(SHA, SHA, run("completed", "success"))).toEqual({
      kind: "passed",
    });
  });
});

describe("stale releases", () => {
  it("are the releases of older merges that wait for approval, never a run started by hand, which may go back", () => {
    const runs = [
      run("waiting", null, { id: 1 }),
      run("waiting", null, { id: 2, event: "workflow_dispatch" }),
      run("in_progress", null, { id: 3 }),
      run("waiting", null, { id: 4, head_sha: NEWER }),
    ];
    expect(staleReleases(runs, NEWER).map((stale) => stale.id)).toEqual([1]);
  });

  it("are cancelled, so the release of the newest main does not wait behind them", async () => {
    const { github, cancelled } = gitHub({
      heads: [NEWER],
      waiting: [run("waiting", null, { id: 7 }), run("waiting", null, { id: 8, head_sha: NEWER })],
    });
    expect(await cancelStale(github, () => {})).toEqual([7]);
    expect(cancelled).toEqual([7]);
  });
});

describe("CI of the pull request", () => {
  const HEAD = "c".repeat(40);
  const BEFORE = "d".repeat(40);
  const passed = run("completed", "success", { id: 7, head_sha: HEAD, event: "pull_request" });
  const pull = (change: Partial<NonNullable<Parameters<typeof gitHub>[0]["pull"]>> = {}) => ({
    merge: { head: HEAD, parent: BEFORE },
    trees: { [SHA]: "t1", [HEAD]: "t1" },
    upToDate: true,
    ci: passed,
    ...change,
  });

  it("lets the release go at once when the pull request had the same files, was up to date and passed", async () => {
    const lines: string[] = [];
    const { github } = gitHub({ ci: [run("queued")], pull: pull() });
    const time = clock();
    expect(await waitForCi(github, { sha: SHA, log: (line) => lines.push(line), ...time })).toBe("passed");
    expect(time.minutes()).toBe(0);
    expect(lines.join("\n")).toContain("CI run 7 of the pull request passed");
  });

  it("waits for CI of main when anything differs or is unknown", async () => {
    const cases = [
      pull({ merge: undefined }),
      pull({ trees: { [SHA]: "t1", [HEAD]: "t2" } }),
      pull({ upToDate: false }),
      pull({ ci: undefined }),
      pull({ ci: run("in_progress", null, { head_sha: HEAD, event: "pull_request" }) }),
      pull({ ci: run("completed", "failure", { head_sha: HEAD, event: "pull_request" }) }),
      pull({ merge: new Error("GET /commits/x/pulls: HTTP 503") }),
    ];
    for (const answers of cases) {
      const { github } = gitHub({ pull: answers });
      expect(await checkedBeforeMerge(github, SHA, () => {})).toBe(false);
      const time = clock();
      const waiting = gitHub({ ci: [run("queued"), run("completed", "success")], pull: answers });
      expect(await waitForCi(waiting.github, { sha: SHA, log: () => {}, ...time })).toBe("passed");
      expect(time.minutes()).toBe(PAUSE_MS / 60_000);
    }
  });

  it("does not hide a newer main: a superseded commit still stops", async () => {
    const { github } = gitHub({ heads: [NEWER], pull: pull() });
    expect(await waitForCi(github, { sha: SHA, log: () => {}, ...clock() })).toBe("superseded");
  });
});

describe("CI of the merge queue", () => {
  const queued = (status: string, conclusion: string | null = null) => run(status, conclusion, { id: 9, event: "merge_group" });

  it("lets the release go at once when the queue's CI passed on this very commit, without a pull request to compare", async () => {
    const lines: string[] = [];
    const { github } = gitHub({ ci: [run("queued")], queue: queued("completed", "success") });
    const time = clock();
    expect(await waitForCi(github, { sha: SHA, log: (line) => lines.push(line), ...time })).toBe("passed");
    expect(time.minutes()).toBe(0);
    expect(lines.join("\n")).toContain("CI run 9 of the merge queue passed");
  });

  it("waits for CI of main when the queue's run did not pass or GitHub fails", async () => {
    for (const queue of [undefined, queued("in_progress"), queued("completed", "failure"), new Error("HTTP 503")]) {
      const { github } = gitHub({ ci: [run("queued"), run("completed", "success")], queue });
      const time = clock();
      expect(await waitForCi(github, { sha: SHA, log: () => {}, ...time })).toBe("passed");
      expect(time.minutes()).toBe(PAUSE_MS / 60_000);
    }
  });

  it("still stops when main moved on", async () => {
    const { github } = gitHub({ heads: [NEWER], queue: queued("completed", "success") });
    expect(await waitForCi(github, { sha: SHA, log: () => {}, ...clock() })).toBe("superseded");
  });
});
