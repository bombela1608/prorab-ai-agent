import type { Preview } from "@storybook/nextjs-vite";
import { Baloo_2, Poppins } from "next/font/google";
import "../src/app/globals.css";

const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const baloo = Baloo_2({ variable: "--font-baloo", subsets: ["latin"], weight: ["600", "700", "800"] });

const preview: Preview = {
  parameters: {
    nextjs: { appDirectory: true },
    // A story with an axe error fails `npm run test:stories`. See docs/ui/README.md#accessibility.
    a11y: { test: "error", options: { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } },
    layout: "padded",
    viewport: {
      options: {
        phone: { name: "Phone 320", styles: { width: "320px", height: "640px" } },
        desktop: { name: "Desktop 1280", styles: { width: "1280px", height: "800px" } },
      },
    },
  },
  decorators: [
    (Story) => (
      <div className={`${poppins.variable} ${baloo.variable} font-body text-text`}>
        <Story />
      </div>
    ),
  ],
};

export default preview;
