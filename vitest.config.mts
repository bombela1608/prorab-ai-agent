import { fileURLToPath } from "node:url";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          // These packages load graphql through CommonJS. Inlined, they share the one copy that our code loads.
          server: { deps: { inline: [/@pothos\//, /graphql-yoga/, /@graphql-tools\//, /@envelop\//, /@graphql-yoga\//] } },
          include: ["src/**/*.test.ts", "test/**/*.test.ts", "infra/**/*.test.ts", "widget/**/*.test.ts"],
          globalSetup: ["test/global-setup.ts"],
          setupFiles: ["test/setup-env.ts"],
          // Containers take some seconds to start.
          hookTimeout: 120_000,
          testTimeout: 30_000,
        },
      },
      {
        // Every story of src/ui in a real browser, with axe. Needs `npx playwright install chromium`.
        extends: true,
        plugins: [storybookTest({ configDir: fileURLToPath(new URL("./.storybook", import.meta.url)) })],
        test: {
          name: "storybook",
          browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: "chromium" }] },
        },
      },
    ],
  },
});
