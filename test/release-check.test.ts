import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDemo, checkRelease, demoAfterBuildLine, exitCodeOf, type Fetch, HEALTH_WAIT_MINUTES, pageAssets, releaseOutcome, summary } from "../scripts/release-check";

// The checks after a release read the pages that a person opens first, with a fake network here. They never sign in.

const APP = "https://app.example.com";
const SIGN_IN_HTML = `<html><head>
<link rel="stylesheet" href="/_next/static/css/app.css" data-precedence="next"/>
<link rel="preload" as="font" href="/_next/static/media/font.woff2"/>
<script src="/_next/static/chunks/main.js" async=""></script>
<script src="https://other.example.net/tracker.js"></script>
<script nonce="abc">self.__next_f=[]</script>
</head><body><h1>Sign in</h1></body></html>`;

type Answer = { status: number; body?: string; location?: string } | Error;

/** A site whose answers come from the table; a list gives one answer per call, and its last one repeats. */
function site(table: Record<string, Answer | Answer[]>) {
  const calls: string[] = [];
  const fetch: Fetch = async (url) => {
    const path = url.slice(APP.length);
    calls.push(path);
    const entry = table[path];
    const answer = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]) : entry;
    if (!answer) return new Response("not found", { status: 404 });
    if (answer instanceof Error) throw answer;
    return new Response(answer.body ?? "", { status: answer.status, headers: answer.location ? { location: answer.location } : {} });
  };
  return { fetch, calls };
}

const healthy = (version = "abc123def456") => ({ status: 200, body: JSON.stringify({ status: "ok", version }) });
const working = (): Record<string, Answer | Answer[]> => ({
  "/health": healthy(),
  "/": { status: 307, location: "/account/sign-in" },
  "/account/sign-in": { status: 200, body: SIGN_IN_HTML },
  "/_next/static/css/app.css": { status: 200 },
  "/_next/static/chunks/main.js": { status: 200 },
  "/demo": { status: 200 },
  "/health/demo": { status: 200, body: JSON.stringify({ status: "ready" }) },
});

function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
    minutes: () => time / 60_000,
  };
}

describe("the checks after a release", () => {
  it("pass when the new version answers, the root leads to sign-in, sign-in loads its files and the demo answers", async () => {
    const { fetch, calls } = site(working());
    const results = await checkRelease(fetch, APP, "abc123def456", clock());
    expect(results.map((result) => [result.name, result.ok])).toEqual([
      ["/health answers ok with version abc123def456", true],
      ["/ answers 307 to /account/sign-in", true],
      ["/account/sign-in answers 200 and its scripts and styles load", true],
      ["/demo answers", true],
    ]);
    // Only the scripts and style sheets of the build, not a font, an inline script or another site.
    expect(calls).toContain("/_next/static/chunks/main.js");
    expect(calls).not.toContain("/_next/static/media/font.woff2");
  });

  it("wait until /health answers with the new version, as the old one may still answer for a moment", async () => {
    const { fetch } = site({ ...working(), "/health": [healthy("old000000000"), new Error("fetch failed"), { status: 503, body: "{}" }, healthy()] });
    const time = clock();
    const [health] = await checkRelease(fetch, APP, "abc123def456", time);
    expect(health.ok).toBe(true);
    expect(time.minutes()).toBeLessThan(1);
  });

  it("fail after the wait when the new version never answers, and check nothing else", async () => {
    const { fetch, calls } = site({ ...working(), "/health": healthy("old000000000") });
    const time = clock();
    const results = await checkRelease(fetch, APP, "abc123def456", time);
    expect(results).toEqual([expect.objectContaining({ ok: false, detail: expect.stringContaining('"version":"old000000000"') })]);
    expect(time.minutes()).toBe(HEALTH_WAIT_MINUTES);
    expect(calls).not.toContain("/account/sign-in");
  });

  it("fail when the root does not lead to sign-in", async () => {
    const { fetch } = site({ ...working(), "/": { status: 200, body: "<html></html>" } });
    const results = await checkRelease(fetch, APP, "abc123def456", clock());
    expect(results[1]).toMatchObject({ ok: false, detail: "status 200, location none" });
  });

  it("fail when a script of sign-in does not load, as the page would not work", async () => {
    const { fetch } = site({ ...working(), "/_next/static/chunks/main.js": { status: 404 } });
    const results = await checkRelease(fetch, APP, "abc123def456", clock());
    expect(results[2]).toMatchObject({ ok: false, detail: "1 of 2 files did not load: /_next/static/chunks/main.js (status 404)" });
  });

  it("fail when sign-in names no script of the build", async () => {
    const { fetch } = site({ ...working(), "/account/sign-in": { status: 200, body: "<html><h1>Sign in</h1></html>" } });
    expect((await checkRelease(fetch, APP, "abc123def456", clock()))[2]).toMatchObject({ ok: false, detail: "the page names no script of the build" });
  });

  it("fail when the demo answers not found, as after the release of #598", async () => {
    const { fetch } = site({ ...working(), "/demo": { status: 404 } });
    expect((await checkRelease(fetch, APP, "abc123def456", clock()))[3]).toMatchObject({ ok: false, detail: "status 404" });
  });

  it("fail when the demo page answers but no copy a visitor can enter is at demo (review of #709)", async () => {
    // The page /demo answers 200 without a copy, so the check asks /health/demo, which signs in to nothing.
    const { fetch, calls } = site({ ...working(), "/health/demo": { status: 503, body: JSON.stringify({ status: "missing" }) } });
    const demo = (await checkRelease(fetch, APP, "abc123def456", clock()))[3];
    expect(demo).toMatchObject({ ok: false, rollback: false });
    expect(demo.detail).toMatch(/^status 200, but \/health\/demo answers 503 \{"status":"missing"\}: no copy a visitor can enter$/);
    expect(calls).toContain("/health/demo");
    expect(calls.some((path) => path.startsWith("/auth"))).toBe(false);
    // A version without the route answers 404: that is no proof of a copy either.
    const { fetch: old } = site({ ...working(), "/health/demo": { status: 404 } });
    expect((await checkRelease(old, APP, "abc123def456", clock()))[3].ok).toBe(false);
  });

  it("pass with a copy at demo, and while the demo is switched off", async () => {
    expect((await checkRelease(site(working()).fetch, APP, "abc123def456", clock()))[3]).toMatchObject({ ok: true, detail: "status 200, a copy at demo" });
    const { fetch } = site({ ...working(), "/health/demo": { status: 200, body: JSON.stringify({ status: "off" }) } });
    expect((await checkRelease(fetch, APP, "abc123def456", clock()))[3]).toMatchObject({ ok: true, detail: "status 200, the demo is switched off" });
  });
});

// Review of #710: a problem of the demo copy never rolls back the app. Only /demo itself not answering does.
describe("a demo copy that is missing", () => {
  const missing = () => site({ ...working(), "/health/demo": { status: 503, body: JSON.stringify({ status: "missing" }) } });

  it("never sends the release back: it is a warning, and the release goes on to build a copy", async () => {
    const results = await checkRelease(missing().fetch, APP, "abc123def456", clock());
    const outcome = releaseOutcome(results, "abc123def456", "fed654cba321");
    expect(outcome.ok).toBe(true);
    expect(outcome.rollbackTo).toBeUndefined();
    expect(outcome.demoProblems.map((problem) => problem.name)).toEqual(["/demo answers"]);
    expect(outcome.text).toMatch(/The demo copy is not ready, so the release builds one now; a problem of the demo never sends the release back\.$/);
    expect(summary(results, outcome.text)).toContain("- WARN /demo answers: status 200, but /health/demo answers 503");
  });

  it("lets the first release, which has no copy and no earlier version, end well and build the copy", async () => {
    const outcome = releaseOutcome(await checkRelease(missing().fetch, APP, "abc123def456", clock()), "abc123def456", undefined);
    expect(outcome).toMatchObject({ ok: true });
    // checkOrGoBack returns on ok, and every release builds the demo after it, the first one too.
    const release = readFileSync("scripts/release.ts", "utf8");
    const main = release.slice(release.indexOf("async function main()"));
    expect(main.indexOf("await buildDemo(stackOutputs(MAIN_STACK)!, mode);")).toBeGreaterThan(main.indexOf("await checkOrGoBack(tag, previous, alarmEmail);"));
    expect(main.slice(main.indexOf("await checkOrGoBack("))).not.toMatch(/if \(.*previous/);
  });

  it("lets a release that adds a role build its copy: the copy of the version before has no login for it", async () => {
    // /health/demo answers missing when a role of DEMO_ROLES has no demo login (src/modules/identity/demo.test.ts).
    const results = await checkRelease(missing().fetch, APP, "abc123def456", clock());
    const outcome = releaseOutcome(results, "abc123def456", "fed654cba321");
    expect(outcome.ok).toBe(true);
    expect(outcome.rollbackTo).toBeUndefined();
  });

  it("never sends the release back when /health/demo fails on the network, as the page answered", async () => {
    const { fetch } = site({ ...working(), "/health/demo": new Error("fetch failed") });
    const results = await checkRelease(fetch, APP, "abc123def456", clock());
    expect(results[3]).toMatchObject({ ok: false, rollback: false, detail: "/health/demo: fetch failed" });
    expect(releaseOutcome(results, "abc123def456", "fed654cba321")).toMatchObject({ ok: true });
    expect(releaseOutcome(results, "abc123def456", "fed654cba321").rollbackTo).toBeUndefined();
  });

  it("ends the check by hand with 0 on a warning of the demo alone, and with 1 when the app fails", async () => {
    expect(exitCodeOf(await checkRelease(missing().fetch, APP, "abc123def456", clock()))).toBe(0);
    expect(exitCodeOf(await checkRelease(site(working()).fetch, APP, "abc123def456", clock()))).toBe(0);
    const { fetch } = site({ ...working(), "/demo": { status: 500 } });
    expect(exitCodeOf(await checkRelease(fetch, APP, "abc123def456", clock()))).toBe(1);
    expect(readFileSync("scripts/release-check.ts", "utf8")).toContain("process.exit(exitCodeOf(results));");
  });

  it("still goes back when /demo itself does not answer", async () => {
    const { fetch } = site({ ...working(), "/demo": { status: 500 } });
    const results = await checkRelease(fetch, APP, "abc123def456", clock());
    expect(results[3]).toMatchObject({ ok: false, detail: "status 500" });
    expect(results[3].rollback).toBeUndefined();
    expect(releaseOutcome(results, "abc123def456", "fed654cba321").rollbackTo).toBe("fed654cba321");
  });

  it("reports the copy again after a build the release waited for, never as a reason to go back", async () => {
    expect(demoAfterBuildLine(await checkDemo(site(working()).fetch, APP))).toBe("After the demo build: /demo answers: status 200, a copy at demo.");
    expect(demoAfterBuildLine(await checkDemo(missing().fetch, APP))).toMatch(/^::error title=Demo company::After the demo build, \/demo answers fails: .*The new version stays online/);
    const release = readFileSync("scripts/release.ts", "utf8");
    const build = release.slice(release.indexOf("async function buildDemo("), release.indexOf("/** The version that runs now:"));
    const after = build.slice(build.indexOf("demoBuildReport(result)"));
    expect(after).toContain("demoAfterBuildLine(await checkDemo(");
    expect(after).not.toContain("deploy(");
    expect(after).not.toContain("throw");
  });
});

describe("pageAssets", () => {
  it("reads scripts and style sheets in any order of attributes, with escaped query strings", () => {
    const html = `<link href="/_next/static/a.css?v=1&amp;x=2" rel="stylesheet"><script async src="/_next/static/b.js"></script>`;
    expect(pageAssets(html, APP)).toEqual(["/_next/static/a.css?v=1&x=2", "/_next/static/b.js"]);
  });
});

describe("the outcome of the checks", () => {
  const failed = [{ name: "/demo answers", ok: false, detail: "status 404" }];

  it("goes back to the version that ran before, the path of --back", () => {
    expect(releaseOutcome(failed, "abc123def456", "fed654cba321")).toEqual({
      ok: false,
      rollbackTo: "fed654cba321",
      text: "The checks of version abc123def456 failed, so the release goes back to version fed654cba321.",
      demoProblems: [],
    });
  });

  it("goes nowhere on the first release, or when the previous version is the same", () => {
    expect(releaseOutcome(failed, "abc123def456", undefined).rollbackTo).toBeUndefined();
    expect(releaseOutcome(failed, "abc123def456", "abc123def456").rollbackTo).toBeUndefined();
  });

  it("is online when every check passed", () => {
    expect(releaseOutcome([{ name: "x", ok: true, detail: "" }], "abc123def456", "fed654cba321")).toEqual({ ok: true, text: "Version abc123def456 is online and passed the checks.", demoProblems: [] });
  });

  it("writes a summary with each check and what the release did", () => {
    expect(summary(failed, "Back to fed654cba321.")).toBe("### Checks after the release\n\n- FAIL /demo answers: status 404\n\nBack to fed654cba321.\n");
  });
});

describe("the release", () => {
  const release = readFileSync("scripts/release.ts", "utf8");
  const main = release.slice(release.indexOf("async function main()"));

  it("notes the running version before the update, checks after it, and starts the demo build only after the checks", () => {
    const previous = main.indexOf("const previous = main ? runningVersion(main) : undefined;");
    const update = main.lastIndexOf("deploy(MAIN_STACK, { alarmEmail, imageTag: tag });");
    expect(previous).toBeGreaterThan(0);
    expect(previous).toBeLessThan(main.indexOf("await prepareDatabase("));
    const checks = main.indexOf("await checkOrGoBack(tag, previous, alarmEmail);");
    expect(checks).toBeGreaterThan(update);
    expect(main.indexOf("buildDemo(")).toBeGreaterThan(checks);
  });

  it("goes back with the same deploy as --back, and fails the job with the summary", () => {
    const goBack = release.slice(release.indexOf("async function checkOrGoBack("), release.indexOf("async function main()"));
    expect(goBack).toContain("deploy(MAIN_STACK, { alarmEmail, imageTag: outcome.rollbackTo });");
    expect(goBack).toContain("jobSummary(summary(results, text));");
    expect(goBack).toMatch(/throw new Error\(/);
  });
});
