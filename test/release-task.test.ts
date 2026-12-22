import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEMO_BUILD,
  DEMO_WAIT_MINUTES,
  demoBuildReport,
  imageExists,
  MIGRATION_POLL_SECONDS,
  MIGRATION_WAIT_MINUTES,
  runningReleaseTasks,
  TaskStillRunsError,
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

  it("waits for the demo build only DEMO_WAIT_MINUTES, and says that the new version is online", async () => {
    const { now, sleep } = clock();
    const error = await waitForStop(() => ({ lastStatus: "RUNNING" }), sleep, now, DEMO_BUILD).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TaskStillRunsError);
    expect((error as Error).message).toMatch(/demo build still runs after 15 minutes. The new version is online/);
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
  it("runs in its own release task after the update, not with the migrations beside the old worker (#631)", () => {
    const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["release:database"]).not.toContain("demo");
    const release = readFileSync("scripts/release.ts", "utf8");
    const update = release.lastIndexOf("deploy(MAIN_STACK, { alarmEmail, imageTag: tag });");
    expect(update).toBeGreaterThan(0);
    expect(release.indexOf("await buildDemo(", update)).toBeGreaterThan(update);
    // Going back only starts an older image: no migrations and no demo build.
    const back = release.slice(release.indexOf("if (back !== -1) {"), release.indexOf("const tag = commit();"));
    expect(back).toContain("deploy(MAIN_STACK, { alarmEmail, imageTag: tag });");
    expect(back).not.toContain("prepareDatabase");
    expect(back).not.toContain("buildDemo");
  });

  it("reports a built copy", () => {
    expect(demoBuildReport({ lastStatus: "STOPPED", exitCode: 0 })).toEqual({ built: true, line: "The demo company is built at demo." });
  });

  it("reports a failed, unstarted or slow build as an error on the run page, and the release still ends well", () => {
    const failed = demoBuildReport({ lastStatus: "STOPPED", exitCode: 1, stoppedReason: "Essential container in task exited" });
    expect(failed.built).toBe(false);
    expect(failed.line).toMatch(/^::error title=Demo company::The demo company was not built \(exit code 1: Essential container in task exited\)\. The new version is online/);
    expect(demoBuildReport({ lastStatus: "STOPPED" }).line).toContain("exit code none");
    expect(demoBuildReport(new TaskStillRunsError(DEMO_BUILD.stillRuns)).line).toBe(`::error title=Demo company::${DEMO_BUILD.stillRuns}`);
  });
});
