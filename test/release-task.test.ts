import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEMO_BUILD,
  DEMO_BUILD_IN_JOB,
  DEMO_TASK_MARK,
  DEMO_WAIT_MINUTES,
  demoBuildMode,
  demoBuildModeLine,
  demoBuildReport,
  demoBuildStarted,
  imageExists,
  MIGRATION_POLL_SECONDS,
  MIGRATION_WAIT_MINUTES,
  RELEASE_TASK_MARK,
  runningReleaseTasks,
  TaskStillRunsError,
  waitForDemoBuilds,
  waitForStop,
  type TaskState,
} from "../scripts/release-task";

const failing = (stderr: string) => () => {
  throw Object.assign(new Error("Command failed: aws ecr describe-images"), { stderr });
};

describe("imageExists", () => {
  it("finds an image that ECR describes", () => {
    expect(imageExists(() => "{}")).toBe(true);
  });

  it("knows an image is missing only when ECR says so", () => {
    expect(imageExists(failing("An error occurred (ImageNotFoundException) when calling the DescribeImages operation"))).toBe(false);
  });

  it("stops on any other failure, so a denied call neither rebuilds the image nor refuses a rollback", () => {
    expect(() => imageExists(failing("An error occurred (AccessDeniedException) when calling the DescribeImages operation"))).toThrow(/could not be read/);
    expect(() => imageExists(failing("An error occurred (ThrottlingException) when calling the DescribeImages operation"))).toThrow(/could not be read/);
  });
});

describe("waitForStop", () => {
  const clock = () => {
    let time = 0;
    return { now: () => time, sleep: async (ms: number) => void (time += ms) };
  };

  it("waits past the 10 minutes of `aws ecs wait` until the task stops", async () => {
    const { now, sleep } = clock();
    const stopsAt = 20 * 60_000;
    const describe = (): TaskState => (now() >= stopsAt ? { lastStatus: "STOPPED", exitCode: 0 } : { lastStatus: "RUNNING" });
    await expect(waitForStop(describe, sleep, now)).resolves.toEqual({ lastStatus: "STOPPED", exitCode: 0 });
    expect(now()).toBeLessThan(stopsAt + MIGRATION_POLL_SECONDS * 1000 + 1);
  });

  it("says the task still runs when it outlasts the wait", async () => {
    const { now, sleep } = clock();
    await expect(waitForStop(() => ({ lastStatus: "RUNNING" }), sleep, now)).rejects.toThrow(/still run/);
    expect(now()).toBeGreaterThanOrEqual(MIGRATION_WAIT_MINUTES * 60_000);
  });

  it("waits for the demo build of the release before only DEMO_WAIT_MINUTES, and says nothing changed", async () => {
    const { now, sleep } = clock();
    const error = await waitForStop(() => ({ lastStatus: "RUNNING" }), sleep, now, DEMO_BUILD).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TaskStillRunsError);
    expect((error as Error).message).toMatch(/demo build of the release before still runs after 15 minutes. Nothing changed online/);
    // A build of a release may first wait for the nightly build behind DEMO_BUILD_LOCK: the message says so.
    expect((error as Error).message).toContain("It may have waited for the nightly build first (DEMO_BUILD_LOCK");
    expect(now()).toBeLessThan(DEMO_WAIT_MINUTES * 60_000 + MIGRATION_POLL_SECONDS * 1000 + 1);
  });
});

describe("runningReleaseTasks", () => {
  const denied = () => {
    throw Object.assign(new Error("Command failed"), { stderr: "An error occurred (AccessDeniedException) when calling the ListTasks operation" });
  };

  it("gives the running release tasks", () => {
    expect(runningReleaseTasks(() => JSON.stringify({ taskArns: ["arn:task/1"] }), () => {})).toEqual(["arn:task/1"]);
  });

  it("warns and gives null when the role may not list tasks", () => {
    const warnings: string[] = [];
    expect(runningReleaseTasks(denied, (text) => warnings.push(text))).toBeNull();
    expect(warnings).toHaveLength(1);
  });

  it("stops on any other failure", () => {
    const throttled = () => {
      throw Object.assign(new Error("Command failed"), { stderr: "ThrottlingException" });
    };
    expect(() => runningReleaseTasks(throttled, () => {})).toThrow("could not be read");
  });
});

describe("the demo build of a release", () => {
  const release = readFileSync("scripts/release.ts", "utf8");
  const clock = () => {
    let time = 0;
    return { now: () => time, sleep: async (ms: number) => void (time += ms) };
  };

  it("runs in its own release task after the update and the checks, not with the migrations beside the old worker (#631)", () => {
    const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["release:database"]).not.toContain("demo");
    const update = release.lastIndexOf("deploy(MAIN_STACK, { alarmEmail, imageTag: tag });");
    expect(update).toBeGreaterThan(0);
    // The checks come first: a failed check goes back, and no copy of the failed version is built.
    const checks = release.indexOf("await checkOrGoBack(tag, previous, alarmEmail);", update);
    expect(checks).toBeGreaterThan(update);
    expect(release.indexOf("buildDemo(", checks)).toBeGreaterThan(checks);
    // Going back only starts an older image: no migrations and no demo build.
    const back = release.slice(release.indexOf("if (back !== -1) {"), release.indexOf("const tag = commit();"));
    expect(back).toContain("deploy(MAIN_STACK, { alarmEmail, imageTag: tag });");
    expect(back).not.toContain("prepareDatabase");
    expect(back).not.toContain("buildDemo");
  });

  it("is started, not waited for, when the release can list tasks: about 9 of the 17.5 minutes of run 51215819201", () => {
    expect(demoBuildMode(true)).toBe("background");
    const build = release.slice(release.indexOf("async function buildDemo("), release.indexOf("/** The version that runs now:"));
    expect(build).toContain("startReleaseTask(main, main.ReleaseTaskDefinition, DEMO_BUILD_COMMAND, DEMO_TASK_MARK)");
    // In the background mode the release returns right after the start.
    const background = build.slice(build.indexOf('if (mode === "background") {'), build.indexOf("return;"));
    expect(background).toContain("demoBuildStarted(task)");
    expect(background).not.toContain("waitForStop");
    expect(DEMO_TASK_MARK).not.toBe(RELEASE_TASK_MARK);
    const line = demoBuildStarted("arn:task/demo");
    expect(line).toContain("arn:task/demo");
    expect(line).toMatch(/does not wait for it\. The copy at demo serves until the new one is complete/);
  });

  it("is waited for in the release job, as before, when the release may not list tasks: no next release could wait for it", () => {
    expect(demoBuildMode(false)).toBe("wait");
    const build = release.slice(release.indexOf("async function buildDemo("), release.indexOf("/** The version that runs now:"));
    const waiting = build.slice(build.indexOf("return;"));
    expect(waiting).toContain("waitForStop(() => describeTask(main, task), sleep, Date.now, DEMO_BUILD_IN_JOB)");
    expect(waiting).toContain("demoBuildReport(result)");
    // The mode comes from the list of tasks before the migrations, and goes to the build.
    expect(release).toContain("const mode = demoBuildMode(await waitForDemoBuilds(");
    expect(release).toContain("await buildDemo(stackOutputs(MAIN_STACK)!, mode);");
  });

  it("logs which mode the release uses", () => {
    expect(demoBuildModeLine("background")).toMatch(/^Demo build: in the background\./);
    expect(demoBuildModeLine("wait")).toMatch(/^Demo build: in the release job, which waits for it\. The release role may not list tasks \(ecs:ListTasks\)/);
    expect(demoBuildModeLine("wait")).toContain("Adding ecs:ListTasks to the release role (deploy ProrabGitHub, infra/github.ts; owner's approval) switches releases to the background build");
    const build = release.slice(release.indexOf("async function buildDemo("), release.indexOf("/** The version that runs now:"));
    expect(build.indexOf("demoBuildModeLine(mode)")).toBeLessThan(build.indexOf("startReleaseTask("));
  });

  it("waits for a build in the release job only DEMO_WAIT_MINUTES, and says that the new version is online", async () => {
    const { now, sleep } = clock();
    const error = await waitForStop(() => ({ lastStatus: "RUNNING" }), sleep, now, DEMO_BUILD_IN_JOB).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TaskStillRunsError);
    expect((error as Error).message).toMatch(/demo build still runs after 15 minutes. The new version is online/);
    expect(now()).toBeLessThan(DEMO_WAIT_MINUTES * 60_000 + MIGRATION_POLL_SECONDS * 1000 + 1);
  });

  it("reports a build that the release job waited for", () => {
    expect(demoBuildReport({ lastStatus: "STOPPED", exitCode: 0 })).toEqual({ built: true, line: "The demo company is built at demo." });
    const failed = demoBuildReport({ lastStatus: "STOPPED", exitCode: 1, stoppedReason: "Essential container in task exited" });
    expect(failed.built).toBe(false);
    expect(failed.line).toMatch(/^::error title=Demo company::The demo company was not built \(exit code 1: Essential container in task exited\)\. The new version is online/);
    expect(demoBuildReport({ lastStatus: "STOPPED" }).line).toContain("exit code none");
    expect(demoBuildReport(new TaskStillRunsError(DEMO_BUILD_IN_JOB.stillRuns)).line).toBe(`::error title=Demo company::${DEMO_BUILD_IN_JOB.stillRuns}`);
  });

  it("is waited for by the next release before its migrations", () => {
    const prepare = release.slice(release.indexOf("async function prepareDatabase("), release.indexOf("function buildDemo("));
    const wait = prepare.indexOf("await waitForDemoBuilds(");
    expect(wait).toBeGreaterThan(0);
    expect(prepare.indexOf("DATABASE_COMMAND")).toBeGreaterThan(wait);
    expect(prepare).toContain('"--started-by", DEMO_TASK_MARK');
  });

  it("waits for each demo build that still runs until it stops", async () => {
    const { now, sleep } = clock();
    const stopsAt = 6 * 60_000;
    const described: string[] = [];
    const listed = await waitForDemoBuilds(
      () => JSON.stringify({ taskArns: ["arn:task/demo"] }),
      (task) => {
        described.push(task);
        return now() >= stopsAt ? { lastStatus: "STOPPED", exitCode: 0 } : { lastStatus: "RUNNING" };
      },
      sleep,
      () => {},
      now,
    );
    expect(listed).toBe(true);
    expect(now()).toBeGreaterThanOrEqual(stopsAt);
    expect(new Set(described)).toEqual(new Set(["arn:task/demo"]));
  });

  it("does not wait when no demo build runs, or when the role may not list tasks yet", async () => {
    const { now, sleep } = clock();
    expect(await waitForDemoBuilds(() => JSON.stringify({ taskArns: [] }), () => ({ lastStatus: "RUNNING" }), sleep, () => {}, now)).toBe(true);
    expect(now()).toBe(0);
    const warnings: string[] = [];
    const denied = () => {
      throw Object.assign(new Error("Command failed"), { stderr: "An error occurred (AccessDeniedException) when calling the ListTasks operation" });
    };
    // Not listed: the release falls back to waiting for its own build in the job.
    expect(await waitForDemoBuilds(denied, () => ({ lastStatus: "RUNNING" }), sleep, (text) => warnings.push(text), now)).toBe(false);
    expect(now()).toBe(0);
    expect(warnings).toHaveLength(1);
  });

  it("stops the next release when the demo build of the release before outlasts the wait", async () => {
    const { now, sleep } = clock();
    const waiting = waitForDemoBuilds(() => JSON.stringify({ taskArns: ["arn:task/demo"] }), () => ({ lastStatus: "RUNNING" }), sleep, () => {}, now);
    await expect(waiting).rejects.toThrow(TaskStillRunsError);
    expect(now()).toBeGreaterThanOrEqual(DEMO_WAIT_MINUTES * 60_000);
  });
});
