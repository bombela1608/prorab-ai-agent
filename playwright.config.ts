import { defineConfig, devices, type ReporterDescription } from "@playwright/test";
import { AI_ANSWERS_FILE } from "./e2e/ai-answers";
import { settlePorts } from "./e2e/ports";

/**
 * The mock dev server and the real server for the integration stories (a production build, so the mock is off, with
 * database and Mailpit). 3000 and 3001 in CI; locally free ports or E2E_MOCK_PORT and E2E_REAL_PORT (e2e/ports.ts).
 */
const PORTS = settlePorts();
const MOCK_PORT = PORTS.mock;
const REAL_PORT = PORTS.real;
const MOCK_URL = `http://localhost:${MOCK_PORT}`;
const REAL_URL = `http://localhost:${REAL_PORT}`;
/** The specs of the integration stories (MVP-I2 onwards). They use only the real server. */
const INTEGRATION = /(onboarding|roles|visit|dashboard|request-to-payment|quote-to-payment|widget|inbox-live|security|session|locations|release-gate|portal|demo|chat-booking|chat-person)\.spec\.ts$/;
/**
 * Tests that measure time. They run alone, after all other tests, so the other projects, the real server and its worker
 * take no processor time from their frames (#79).
 */
const SPEED = /@speed/;
/**
 * What the real server and its worker need besides .env.local: no mock, links that lead to the real server, and the
 * demo switched on for e2e/demo-session.spec.ts.
 */
const REAL_ENV = {
  MOCK_API: "0",
  APP_URL: REAL_URL,
  DEMO_ENABLED: "true",
  // PILOT-I1: the server only decides that AI answers, for which a model must be set; a production build refuses the
  // fake, so it gets a model that is never connected. The worker writes the answers, with the fake (WORKER_ENV).
  AI_MODEL: "openrouter:e2e/never-connected-2026-01-01",
};
/** The worker answers the chat with the fake language model, whose answers the chat specs write (e2e/ai-answers.ts). */
const WORKER_ENV = { ...REAL_ENV, AI_MODEL: "fake:written", AI_FAKE_ANSWERS_FILE: AI_ANSWERS_FILE };
/**
 * The servers that a run starts: `mock` (the dev server with the mock API, and the warm-up of its pages), `real` (the
 * production build and its worker), or both. CI runs the projects in separate jobs (.github/workflows/ci.yml), and each
 * job starts only what its project uses. `npm run e2e:gate` (RELEASE_GATE, #462) runs only the release gate in the
 * integration project, so it starts only `real`.
 */
export const SERVERS = process.env.RELEASE_GATE ? "real" : (process.env.E2E_SERVERS ?? "all");
const MOCK = SERVERS !== "real";
const REAL = SERVERS !== "mock";
// Only the app: the mock answers in it, and global setup migrates the database of .env.local. Locally the stack of
// compose.yaml must run (`docker compose up --detach --wait`, or `npm run dev` once).
const MOCK_SERVER = {
  command: `npx next dev --port ${MOCK_PORT}`,
  url: `${MOCK_URL}/health`,
  env: { APP_URL: MOCK_URL },
  reuseExistingServer: PORTS.reuse,
  timeout: 180_000,
};

/** The production build and its worker, for the integration stories. */
const REAL_SERVERS = [
  {
    // CI builds before the tests; locally the build runs here.
    command: process.env.CI ? `npx next start --port ${REAL_PORT}` : `npm run build && npx next start --port ${REAL_PORT}`,
    url: `${REAL_URL}/health`,
    env: REAL_ENV,
    reuseExistingServer: PORTS.reuse,
    timeout: 600_000,
  },
  {
    // Sends the emails and fires the timers of the real server. Card refunds go to the fake provider (PILOT-I2); only
    // the worker talks to it, and a production build refuses a fake adapter, so the server does not get it.
    command: "npm run worker",
    wait: { stdout: /Worker started/ },
    env: { ...WORKER_ENV, PAYMENTS_ADAPTER: "fake" },
    reuseExistingServer: PORTS.reuse,
    timeout: 120_000,
  },
];

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // In CI also a blob per job, which the job e2e merges into one report with the time of each test.
  // With E2E_SHARD (`2/3`), the runners of a CI job split the tests by their recorded time (e2e/shard.ts).
  reporter: [
    ...(process.env.CI ? (["github", "blob"] as const) : (["list"] as const)).map((name): ReporterDescription => [name]),
    ...(process.env.E2E_SHARD ? [["./e2e/shard-reporter.ts"] satisfies ReporterDescription] : []),
  ],
  use: { trace: "retain-on-failure" },
  // Brings the database of .env.local to the migrations of this checkout (e2e/setup/migrate.ts), then compiles the
  // first pages of the mock server before the first test asks for them (#44).
  globalSetup: MOCK ? ["./e2e/setup/migrate.ts", "./e2e/setup/warm-up.ts"] : ["./e2e/setup/migrate.ts"],
  // The first request to each page of a dev server compiles it.
  expect: { timeout: 10_000 },
  projects: [
    // The pages with the mock API (MOCK_API=1 in .env.example), which a production build never serves.
    { name: "chromium", testIgnore: INTEGRATION, grepInvert: SPEED, use: { ...devices["Desktop Chrome"], baseURL: MOCK_URL } },
    // MVP-I2 and later: the whole path with the real server, the real database and emails from Mailpit.
    // One test at a time: they share Mailpit, whose chaos (MVP-I4) refuses every email while it is on.
    { name: "integration", testMatch: INTEGRATION, workers: 1, use: { ...devices["Desktop Chrome"], baseURL: REAL_URL } },
    // Starts when both projects above are done, so the runner has nothing else to do.
    {
      name: "speed",
      testIgnore: INTEGRATION,
      grep: SPEED,
      dependencies: ["chromium", "integration"],
      use: { ...devices["Desktop Chrome"], baseURL: MOCK_URL },
    },
  ],
  // Locally a server is used as it is only on a port chosen with E2E_MOCK_PORT and E2E_REAL_PORT.
  webServer: [...(MOCK ? [MOCK_SERVER] : []), ...(REAL ? REAL_SERVERS : [])],
});
