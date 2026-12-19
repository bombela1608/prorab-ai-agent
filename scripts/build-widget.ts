// `npm run widget:build`: builds the chat widget (PILOT-F1), the button script and the chat page, and fails when the
// script is larger than PILOT-F1 allows. `npm run build` runs it before Next.js, so the image and CI always have it.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

/** The script on the page of the company may be at most 30 KB compressed (PILOT-F1, decided). */
export const WIDGET_SCRIPT_MAX_BYTES = 30 * 1024;
export const WIDGET_SCRIPT = "widget/dist/loader.js";

const watch = process.argv.includes("--watch");

function vite(part: "loader" | "frame") {
  const args = ["vite", "build", "-c", "widget/vite.config.mts", "--logLevel", "warn", ...(watch ? ["--watch"] : [])];
  execFileSync("npx", args, { stdio: "inherit", env: { ...process.env, WIDGET_PART: part } });
}

if (watch) {
  // `npm run dev` keeps both parts up to date; the size is checked by the build.
  for (const part of ["loader", "frame"] as const) {
    spawn("npx", ["vite", "build", "-c", "widget/vite.config.mts", "--logLevel", "warn", "--watch"], { stdio: "inherit", env: { ...process.env, WIDGET_PART: part } });
  }
} else {
  vite("loader");
  vite("frame");
  const size = gzipSync(readFileSync(WIDGET_SCRIPT)).length;
  if (size > WIDGET_SCRIPT_MAX_BYTES) {
    console.error(`${WIDGET_SCRIPT} is ${size} bytes compressed. PILOT-F1 allows at most ${WIDGET_SCRIPT_MAX_BYTES}.`);
    process.exit(1);
  }
  console.log(`Chat widget built. The script is ${size} bytes compressed, at most ${WIDGET_SCRIPT_MAX_BYTES}.`);
}
