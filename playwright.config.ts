import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 3000;
/** The real server for the integration stories: a production build, so the mock is off, with database and Mailpit. */
const REAL_PORT = 3001;
const REAL_URL = `http://localhost:${REAL_PORT}`;
/** The specs of the integration stories (MVP-I2 onwards). They use only the real server. */
const INTEGRATION = /(onboarding|roles|visit|dashboard|request-to-payment|widget|inbox-live|security|session|locations|release-gate|portal|demo)\.spec\.ts$/;
/**
 * Tests that measure time. They run alone, after all other tests, so the other projects, the real server and its worker
 * take no processor time from their frames (#79).
 */
const SPEED = /@speed/;
/**
 * What the real server and its worker need besides .env.local: no mock, links that lead to the real server, and the
 * demo switched on for e2e/demo-session.spec.ts.
 */
const REAL_ENV = { MOCK_API: "0", APP_URL: REAL_URL, DEMO_ENABLED: "true" };
/**
 * Set by `npm run e2e:gate`, which runs only the release gate in the integration project (#462): the mock server and
 * the warm-up of its pages are then not needed, and are left out.
 */
const GATE_ONLY = Boolean(process.env.RELEASE_GATE);
const MOCK_SERVER = {
  command: process.env.CI ? `npx next dev --port ${MOCK_PORT}` : "npm run dev",
  url: `http://localhost:${MOCK_PORT}/health`,
  reuseExistingServer: !process.env.CI,
  timeout: 180_000,
};

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { trace: "retain-on-failure" },
  // Brings the database of .env.local to the migrations of this checkout (e2e/setup/migrate.ts), then compiles the
  // first pages of the mock server before the first test asks for them (#44).
  globalSetup: GATE_ONLY ? ["./e2e/setup/migrate.ts"] : ["./e2e/setup/migrate.ts", "./e2e/setup/warm-up.ts"],
  // The first request to each page of a dev server compiles it.
  expect: { timeout: 10_000 },
  projects: [
    // The pages with the mock API (MOCK_API=1 in .env.example), which a production build never serves.
    { name: "chromium", testIgnore: INTEGRATION, grepInvert: SPEED, use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${MOCK_PORT}` } },
    // MVP-I2 and later: the whole path with the real server, the real database and emails from Mailpit.
    // One test at a time: they share Mailpit, whose chaos (MVP-I4) refuses every email while it is on.
    { name: "integration", testMatch: INTEGRATION, workers: 1, use: { ...devices["Desktop Chrome"], baseURL: REAL_URL } },
    // Starts when both projects above are done, so the runner has nothing else to do.
    {
      name: "speed",
      testIgnore: INTEGRATION,
      grep: SPEED,
      dependencies: ["chromium", "integration"],
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${MOCK_PORT}` },
    },
  ],
  // Locally a running `npm run dev` is used for the mock; the real server is built once, as in CI.
  webServer: [
    ...(GATE_ONLY ? [] : [MOCK_SERVER]),
    {
      // CI builds before the tests; locally the build runs here.
      command: process.env.CI ? `npx next start --port ${REAL_PORT}` : `npm run build && npx next start --port ${REAL_PORT}`,
      url: `${REAL_URL}/health`,
      env: REAL_ENV,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
    },
    {
      // Sends the emails and fires the timers of the real server.
      command: "npm run worker",
      wait: { stdout: /Worker started/ },
      env: REAL_ENV,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
