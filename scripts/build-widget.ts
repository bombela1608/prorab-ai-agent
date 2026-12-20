// `npm run widget:build`: builds the chat widget (PILOT-F1), the button script and the chat page, and fails when the
// script is larger than PILOT-F1 allows. `npm run build` runs it before Next.js, so the image and CI always have it.
// `--watch` (scripts/dev.ts) builds once, then keeps both parts up to date.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

/** The script on the page of the company may be at most 30 KB compressed (PILOT-F1, decided). */
export const WIDGET_SCRIPT_MAX_BYTES = 30 * 1024;
export const WIDGET_SCRIPT = "widget/dist/loader.js";

const PARTS = ["loader", "frame"] as const;
type Part = (typeof PARTS)[number];
const VITE_BUILD = ["vite", "build", "-c", "widget/vite.config.mts", "--logLevel", "warn"];

/** A running watcher: its end and a failure to start it. */
export interface Watcher {
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

/** What the watch mode does to the world, so a test can give fakes. */
export interface WidgetTools {
  build(part: Part): void;
  watch(part: Part): Watcher;
  exit(code: number): void;
}

const viteEnvironment = (part: Part) => ({ ...process.env, WIDGET_PART: part });

const realTools: WidgetTools = {
  build: (part) => execFileSync("npx", VITE_BUILD, { stdio: "inherit", env: viteEnvironment(part) }),
  watch: (part) => spawn("npx", [...VITE_BUILD, "--watch"], { stdio: "inherit", env: viteEnvironment(part) }),
  exit: (code) => process.exit(code),
};

/**
 * Builds both parts once, so /widget.js and /frame exist when the app starts, then watches them. A watcher that stops
 * or cannot start ends the script with an error, so `concurrently --kill-others` in `npm run dev` stops the rest.
 */
export function watchWidget(tools: WidgetTools = realTools) {
  for (const part of PARTS) tools.build(part);
  for (const part of PARTS) {
    const watcher = tools.watch(part);
    watcher.on("exit", (code, signal) => {
      console.error(`The ${part} watcher of the chat widget stopped (${signal ?? `exit code ${code}`}).`);
      tools.exit(1);
    });
    watcher.on("error", (error) => {
      console.error(`The ${part} watcher of the chat widget did not start: ${error.message}`);
      tools.exit(1);
    });
  }
}

/** Builds both parts and fails when the script is larger than PILOT-F1 allows. */
function buildWidget() {
  for (const part of PARTS) realTools.build(part);
  const size = gzipSync(readFileSync(WIDGET_SCRIPT)).length;
  if (size > WIDGET_SCRIPT_MAX_BYTES) {
    console.error(`${WIDGET_SCRIPT} is ${size} bytes compressed. PILOT-F1 allows at most ${WIDGET_SCRIPT_MAX_BYTES}.`);
    process.exit(1);
  }
  console.log(`Chat widget built. The script is ${size} bytes compressed, at most ${WIDGET_SCRIPT_MAX_BYTES}.`);
}

if (process.argv[1]?.endsWith("build-widget.ts")) {
  if (process.argv.includes("--watch")) watchWidget();
  else buildWidget();
}
