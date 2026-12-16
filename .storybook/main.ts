import type { StorybookConfig } from "@storybook/nextjs-vite";

// Storybook of src/ui: every component in all its states. `npm run storybook` opens it; `npm run test:stories` checks each story with axe.
const config: StorybookConfig = {
  stories: ["../src/**/*.stories.tsx"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-vitest"],
  framework: { name: "@storybook/nextjs-vite", options: {} },
};

export default config;
