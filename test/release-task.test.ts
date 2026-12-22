import { describe, expect, it } from "vitest";
import { buildDemoCopy, imageExists, MIGRATION_POLL_SECONDS, MIGRATION_WAIT_MINUTES, runningReleaseTasks, waitForStop, type TaskState } from "../scripts/release-task";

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

describe("buildDemoCopy", () => {
  it("builds the demo company after the migrations", () => {
    const warnings: string[] = [];
    expect(buildDemoCopy(() => 0, (text) => warnings.push(text))).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("lets the release go on when the build fails or does not start, and says so in the log", () => {
    const warnings: string[] = [];
    expect(buildDemoCopy(() => 1, (text) => warnings.push(text))).toBe(false);
    expect(buildDemoCopy(() => null, (text) => warnings.push(text))).toBe(false);
    expect(warnings).toEqual([expect.stringMatching(/not built \(exit code 1\); the release goes on/), expect.stringMatching(/exit code none/)]);
  });
});
