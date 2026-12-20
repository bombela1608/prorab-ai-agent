import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The settings of .env.example, so the worker starts as it does after `git clone`.
function exampleSettings(): Record<string, string> {
  return Object.fromEntries(
    readFileSync(".env.example", "utf8")
      .split("\n")
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

/** Nothing listens on port 1, so every round fails to reach the database at once. */
const UNREACHABLE_DATABASE = "postgresql://prorab_app:secret-of-the-test@127.0.0.1:1/prorab";

function startWorker(env: Record<string, string>) {
  // Node runs the worker directly, so SIGTERM reaches the worker and not a wrapper such as npx.
  const child = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    // Settings in the environment win over .env.local, so the test decides every setting.
    env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, exited, output: () => output };
}

async function waitFor(check: () => boolean, ms: number) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("Timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * The worker starts through tsx, which takes long on a busy machine, and may take STOP_GRACE_MS (30 s, in worker.ts,
 * which a test cannot import without starting a worker) to stop. The tests wait for both, so a slow start under load
 * does not fail them (#107).
 */
const START_WAIT_MS = 60_000;
const STOP_WAIT_MS = 30_000;
const WORKER_TEST_MS = START_WAIT_MS + STOP_WAIT_MS + 10_000;

describe("worker", { timeout: WORKER_TEST_MS }, () => {
  it("starts and stops cleanly on SIGTERM", async () => {
    // A worker stops after its round. With the database of .env.example, a round works through every company of the
    // developer's own database and took 13 seconds there, so the test failed when the suite ran beside it. Nothing
    // listens on port 1: each round ends at once, and the test touches no database of a person.
    const worker = startWorker({ ...exampleSettings(), DATABASE_URL: UNREACHABLE_DATABASE });
    await waitFor(() => worker.output().includes("Worker started"), START_WAIT_MS);
    worker.child.kill("SIGTERM");
    expect(await worker.exited).toBe(0);
    expect(worker.output()).toContain("Worker stopped");
  });

  it("stops at the start and names a missing setting", async () => {
    const settings = exampleSettings();
    delete settings.DATABASE_URL;
    const worker = startWorker({ ...settings, DATABASE_URL: "" });
    expect(await worker.exited).toBe(1);
    expect(worker.output()).toContain("DATABASE_URL is missing");
  });

  it("logs the name of a failed round, not its message", async () => {
    const worker = startWorker({ ...exampleSettings(), DATABASE_URL: UNREACHABLE_DATABASE });
    await waitFor(() => worker.output().includes("Worker round failed"), START_WAIT_MS);
    worker.child.kill("SIGTERM");
    await worker.exited;
    const line = JSON.parse(worker.output().split("\n").find((text) => text.includes("Worker round failed"))!);
    expect(line.errorName).toEqual(expect.any(String));
    expect(line).not.toHaveProperty("error");
    expect(worker.output()).toContain("Error reported");
  });
});

