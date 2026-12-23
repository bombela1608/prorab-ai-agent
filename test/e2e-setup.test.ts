import { afterEach, describe, expect, it, vi } from "vitest";

// The integration specs use the database of .env.local. A database behind the migrations of the checkout made them fail
// on a missing column, so Playwright migrates it before any test runs.

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));
// Fixed ports, so reading the config asks no child process for a free one (e2e/ports.ts).
process.env.E2E_MOCK_PORT = "3000";
process.env.E2E_REAL_PORT = "3001";

afterEach(() => {
  vi.clearAllMocks();
});

describe("the global setup of the end-to-end tests", () => {
  it("migrates the database first, before the warm-up and any test", async () => {
    const config = (await import("../playwright.config")).default;
    expect(config.globalSetup).toEqual(["./e2e/setup/migrate.ts", "./e2e/setup/warm-up.ts"]);
  });

  it("starts only the servers of the job: the mock server alone, the real server and worker alone, or the gate", async () => {
    const servers = async (env: Record<string, string | undefined>) => {
      vi.resetModules();
      const saved = { E2E_SERVERS: process.env.E2E_SERVERS, RELEASE_GATE: process.env.RELEASE_GATE };
      Object.assign(process.env, env);
      for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name];
      try {
        const config = (await import("../playwright.config")).default;
        const commands = (config.webServer as { command: string }[]).map((server) => server.command);
        return { setup: config.globalSetup, commands };
      } finally {
        for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    };
    const mock = await servers({ E2E_SERVERS: "mock", RELEASE_GATE: undefined });
    expect(mock.commands).toEqual([expect.stringContaining("dev")]);
    expect(mock.setup).toEqual(["./e2e/setup/migrate.ts", "./e2e/setup/warm-up.ts"]);
    const real = await servers({ E2E_SERVERS: "real", RELEASE_GATE: undefined });
    expect(real.commands).toEqual([expect.stringContaining("next start"), "npm run worker"]);
    expect(real.setup).toEqual(["./e2e/setup/migrate.ts"]);
    // The release gate (#462) is unchanged: the real server and the worker, without the mock and its warm-up.
    const gate = await servers({ E2E_SERVERS: undefined, RELEASE_GATE: "1" });
    expect(gate).toEqual(real);
    expect((await servers({ E2E_SERVERS: undefined, RELEASE_GATE: undefined })).commands).toHaveLength(3);
  });

  it("applies the migrations of this checkout with prisma migrate deploy", async () => {
    const { execFileSync } = await import("node:child_process");
    (await import("../e2e/setup/migrate")).default();
    expect(execFileSync).toHaveBeenCalledWith("npx", ["prisma", "migrate", "deploy"], expect.anything());
  });
});
