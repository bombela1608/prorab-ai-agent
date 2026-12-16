import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// SDKs of outside services. Only their adapter in src/platform/<interface>/ may import them. See docs/architecture.md#interfaces.
const OUTSIDE_SDKS = [
  "@aws-sdk/*",
  "nodemailer",
  "stripe",
  "twilio",
  "openai",
  "@anthropic-ai/*",
  "@openrouter/*",
  "nats",
  "@slack/*",
  "intuit-oauth",
  "node-quickbooks",
];

// Folders of adapters. Each one may import the SDK that its adapter needs.
const ADAPTER_FOLDERS = ["files", "email", "events", "live", "error-reporter"].map((name) => `src/platform/${name}/**`);

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ADAPTER_FOLDERS,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: OUTSIDE_SDKS,
              message: "Use the interface in src/platform. Only its adapter may import the SDK of an outside service.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**", "docs/tools/**"]),
]);

export default eslintConfig;
