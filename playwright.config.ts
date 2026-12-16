import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  // The first request to each page of a dev server compiles it.
  expect: { timeout: 10_000 },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The pages need the mock API (MOCK_API=1 in .env.example), which a production build never serves, so CI also runs a dev server.
  // Locally a running `npm run dev` is used.
  webServer: {
    command: process.env.CI ? "npx next dev --port 3000" : "npm run dev",
    url: `http://localhost:${PORT}/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
