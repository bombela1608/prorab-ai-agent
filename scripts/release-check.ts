// The checks after a release (scripts/release.ts): the pages that a person opens first must answer with the new version.
// They only read: no sign-in, no form, no email. Run them by hand as a dry run, without any change:
//
//   npx tsx scripts/release-check.ts https://app.prorabagent.com [--version <commit>]
//
// It prints one line per check and ends with code 1 if one fails, except a warning of the demo copy (WARN), which never
// sends a release back.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** How long the new version may take until /health answers with it. CDK already waited until ECS was stable. */
export const HEALTH_WAIT_MINUTES = 5;
/** Time between two calls of /health. */
export const HEALTH_POLL_SECONDS = 10;
/** The root sends a visitor without a session to sign-in with this status (src/proxy.ts). */
export const ROOT_REDIRECT_STATUS = 307;
export const SIGN_IN_PATH = "/account/sign-in";
export const DEMO_PATH = "/demo";
/** Only the files of the build are checked, not addresses of other sites. */
const ASSET_PREFIX = "/_next/";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/**
 * One check. `rollback: false` marks a failure that never sends the release back: a problem of the demo copy, which the
 * release repairs with its own demo build (review of #710). Every other failure goes back.
 */
export type CheckResult = { name: string; ok: boolean; detail: string; rollback?: false };

interface Clock {
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const realClock: Clock = { sleep: (ms) => new Promise((done) => setTimeout(done, ms)), now: Date.now };

/** One call, with a failure of the network as a result, not as an exception. */
async function call(fetch: Fetch, url: string): Promise<Response | Error> {
  try {
    return await fetch(url, { redirect: "manual" });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** Waits until /health answers 200 with `ok` and, if given, the version. */
export async function checkHealth(fetch: Fetch, base: string, version: string | undefined, clock: Clock = realClock): Promise<CheckResult> {
  const name = version ? `/health answers ok with version ${version}` : "/health answers ok";
  const end = clock.now() + HEALTH_WAIT_MINUTES * 60_000;
  let last = "no answer";
  for (;;) {
    const answer = await call(fetch, `${base}/health`);
    if (answer instanceof Error) last = answer.message;
    else {
      const body = (await answer.json().catch(() => ({}))) as { status?: string; version?: string };
      if (answer.status === 200 && body.status === "ok" && (!version || body.version === version)) return { name, ok: true, detail: "" };
      last = `status ${answer.status}, ${JSON.stringify(body)}`;
    }
    if (clock.now() >= end) return { name, ok: false, detail: `after ${HEALTH_WAIT_MINUTES} minutes: ${last}` };
    await clock.sleep(HEALTH_POLL_SECONDS * 1000);
  }
}

/** The root leads to sign-in. */
export async function checkRoot(fetch: Fetch, base: string): Promise<CheckResult> {
  const name = `/ answers ${ROOT_REDIRECT_STATUS} to ${SIGN_IN_PATH}`;
  const answer = await call(fetch, `${base}/`);
  if (answer instanceof Error) return { name, ok: false, detail: answer.message };
  const location = answer.headers.get("location") ?? "";
  const target = location ? new URL(location, base).pathname : "";
  if (answer.status === ROOT_REDIRECT_STATUS && target === SIGN_IN_PATH) return { name, ok: true, detail: "" };
  return { name, ok: false, detail: `status ${answer.status}, location ${location || "none"}` };
}

/** The scripts and style sheets of the build that a page loads, as paths on the same host. */
export function pageAssets(html: string, base: string): string[] {
  const assets = new Set<string>();
  for (const tag of html.match(/<(script|link)\b[^>]*>/gi) ?? []) {
    const attribute = (attributeName: string) => new RegExp(`\\s${attributeName}="([^"]+)"`, "i").exec(tag)?.[1];
    const isStyle = /^<link/i.test(tag) && attribute("rel")?.split(/\s+/).includes("stylesheet");
    const address = /^<script/i.test(tag) ? attribute("src") : isStyle ? attribute("href") : undefined;
    if (!address) continue;
    const url = new URL(address.replaceAll("&amp;", "&"), base);
    if (url.origin === new URL(base).origin && url.pathname.startsWith(ASSET_PREFIX)) assets.add(url.pathname + url.search);
  }
  return [...assets];
}

/** The sign-in page answers 200, and every script and style sheet of the build on it loads. */
export async function checkSignIn(fetch: Fetch, base: string): Promise<CheckResult> {
  const name = `${SIGN_IN_PATH} answers 200 and its scripts and styles load`;
  const answer = await call(fetch, `${base}${SIGN_IN_PATH}`);
  if (answer instanceof Error) return { name, ok: false, detail: answer.message };
  if (answer.status !== 200) return { name, ok: false, detail: `status ${answer.status}` };
  const assets = pageAssets(await answer.text(), base);
  if (!assets.some((asset) => asset.endsWith(".js") || asset.includes(".js?"))) return { name, ok: false, detail: "the page names no script of the build" };
  const failed: string[] = [];
  for (const asset of assets) {
    const file = await call(fetch, `${base}${asset}`);
    if (file instanceof Error || file.status !== 200) failed.push(`${asset} (${file instanceof Error ? file.message : `status ${file.status}`})`);
  }
  if (failed.length) return { name, ok: false, detail: `${failed.length} of ${assets.length} files did not load: ${failed.join(", ")}` };
  return { name, ok: true, detail: `${assets.length} files` };
}

/** Says whether a visitor can enter the demo: a complete copy at `demo` with a demo login per role (src/app/health/demo). */
export const DEMO_STATE_PATH = "/health/demo";

/**
 * The public demo answers, and a visitor can enter it. The page /demo answers 200 whether a copy exists or not, so
 * DEMO_STATE_PATH proves the copy: `ready`, or `off` while the demo is switched off. Neither signs in or changes anything.
 * The copy is the one at `demo` before this release: the release starts its demo build after the checks.
 */
export async function checkDemo(fetch: Fetch, base: string): Promise<CheckResult> {
  const name = `${DEMO_PATH} answers`;
  const page = await call(fetch, `${base}${DEMO_PATH}`);
  if (page instanceof Error) return { name, ok: false, detail: page.message };
  // A redirect is an answer of the page too.
  if (page.status >= 400) return { name, ok: false, detail: `status ${page.status}` };
  const state = await call(fetch, `${base}${DEMO_STATE_PATH}`);
  // The page answered, so the app works: a failure of the network on this call is a problem of the demo, as `missing` is.
  if (state instanceof Error) return { name, ok: false, rollback: false, detail: `${DEMO_STATE_PATH}: ${state.message}` };
  const body = (await state.json().catch(() => ({}))) as { status?: string };
  if (state.status === 200 && body.status === "ready") return { name, ok: true, detail: `status ${page.status}, a copy at demo` };
  if (state.status === 200 && body.status === "off") return { name, ok: true, detail: `status ${page.status}, the demo is switched off` };
  // The page answers, so the app works: the copy is missing or lacks a login, as for the first release or a new role.
  // The release goes on and builds one; going back would not bring a copy either.
  return { name, ok: false, rollback: false, detail: `status ${page.status}, but ${DEMO_STATE_PATH} answers ${state.status} ${JSON.stringify(body)}: no copy a visitor can enter` };
}

/** The line about the copy after a demo build that the release waited for. Never a reason to go back. */
export function demoAfterBuildLine(result: CheckResult): string {
  if (result.ok) return `After the demo build: ${result.name}: ${result.detail}.`;
  return `::error title=Demo company::After the demo build, ${result.name} fails: ${result.detail}. The new version stays online; see the Release log group in CloudWatch.`;
}

/** All checks after a release, in the order a person meets them. Health first: without the new version the rest says little. */
export async function checkRelease(fetch: Fetch, base: string, version: string | undefined, clock: Clock = realClock): Promise<CheckResult[]> {
  const health = await checkHealth(fetch, base, version, clock);
  if (!health.ok) return [health];
  return [health, await checkRoot(fetch, base), await checkSignIn(fetch, base), await checkDemo(fetch, base)];
}

/**
 * What a release does after its checks: nothing, or go back to the version that ran before it. `demoProblems` are the
 * failed checks of the demo copy, which never go back: the release reports them and builds a copy.
 */
export type Outcome = { ok: boolean; rollbackTo?: string; text: string; demoProblems: CheckResult[] };

/**
 * The outcome of the checks of the release of `tag`. If one failed, the release goes back to `previous`, the version
 * that ran before the update, as `npm run release -- --back <previous>` would. The first release has no previous version.
 */
export function releaseOutcome(results: CheckResult[], tag: string, previous: string | undefined): Outcome {
  const demoProblems = results.filter((result) => !result.ok && result.rollback === false);
  const failed = results.filter((result) => !result.ok && result.rollback !== false);
  if (failed.length === 0) {
    const demo = demoProblems.length ? " The demo copy is not ready, so the release builds one now; a problem of the demo never sends the release back." : "";
    return { ok: true, text: `Version ${tag} is online and passed the checks.${demo}`, demoProblems };
  }
  if (previous && previous !== tag) {
    return { ok: false, rollbackTo: previous, text: `The checks of version ${tag} failed, so the release goes back to version ${previous}.`, demoProblems };
  }
  return { ok: false, text: `The checks of version ${tag} failed, and no earlier version is known, so nothing goes back. Fix the cause and release again.`, demoProblems };
}

/** The exit code of the check by hand: 1 when a check that sends a release back failed; a warning of the demo alone is 0. */
export function exitCodeOf(results: CheckResult[]): 0 | 1 {
  return results.some((result) => !result.ok && result.rollback !== false) ? 1 : 0;
}

/** One line per check, for the log. */
export function reportLines(results: CheckResult[]): string[] {
  return results.map((result) => `${result.ok ? "PASS" : result.rollback === false ? "WARN" : "FAIL"} ${result.name}${result.detail ? `: ${result.detail}` : ""}`);
}

/** The summary of the job on GitHub (Markdown): what failed and what the release did about it. */
export function summary(results: CheckResult[], outcome: string): string {
  return [`### Checks after the release`, "", ...reportLines(results).map((line) => `- ${line}`), "", outcome, ""].join("\n");
}

async function main() {
  const [url, ...rest] = process.argv.slice(2);
  if (!url) throw new Error("Give the address of the app: npx tsx scripts/release-check.ts https://app.prorabagent.com [--version <commit>]");
  const flag = rest.indexOf("--version");
  const version = flag === -1 ? undefined : rest[flag + 1];
  const results = await checkRelease(fetch, url.replace(/\/+$/, ""), version);
  for (const line of reportLines(results)) console.log(line);
  process.exit(exitCodeOf(results));
}

// Real paths, not a URL with a path: import.meta.url writes a space as %20 and follows links (/var is /private/var on
// a Mac), and the script would do nothing there.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
