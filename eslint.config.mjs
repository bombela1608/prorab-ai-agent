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
const ADAPTER_FOLDERS = ["files", "email", "events", "live", "error-reporter", "geocoder"].map((name) => `src/platform/${name}/**`);

// Components use tokens only. See "Visual rules" in docs/ui/README.md. Raw colors, pixel sizes and Tailwind's own palette are refused.
const RAW_STYLE = String.raw`#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\[-?\d+(\.\d+)?px\]|\b(bg|text|border|ring|outline|fill|stroke|from|to|via|divide|shadow)-(white|black|(gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b`;
const TOKENS_ONLY = "Use the tokens of src/ui/tokens.css, such as bg-brand or text-text-muted, not raw colors or pixel sizes.";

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
  {
    files: ["src/ui/**/*.tsx", "src/app/t/**/*.tsx", "src/app/mock/**/*.tsx"],
    ignores: ["**/*.stories.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=/${RAW_STYLE}/]`, message: TOKENS_ONLY },
        { selector: `TemplateElement[value.raw=/${RAW_STYLE}/]`, message: TOKENS_ONLY },
      ],
    },
  },
  // The function of infra/smtp-password runs in Lambda as plain CommonJS, where require is the way to load modules.
  { files: ["infra/smtp-password/**/*.js"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  // infra/cdk.out is the output of `cdk synth`.
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**", "docs/tools/**", "infra/cdk.out/**", "widget/dist/**", "public/chat/**"]),
]);

export default eslintConfig;
