// Checks the Content-Security-Policy of a running app from outside, after a release (#50, MVP-I5). Read-only: no login,
// no form is sent, nothing is written. Prints one PASS, FAIL or SKIP line per check and ends with code 1 on any FAIL.
//
//   npx tsx scripts/csp-check.ts https://app.prorabagent.com [--widget https://widget.prorabagent.com]
//
// Without --widget the widget host is widget.<platform>, as src/platform/hosts.ts makes it from the app address.
import { chromium, type Browser } from "@playwright/test";

const SIGN_IN = "/account/sign-in";
/** An address that is no page, for the page of an unknown address. */
const UNKNOWN = "/csp-check/no-such-page";
const HEALTH = "/health";
const FRAME = "/frame";
const CSP = "content-security-policy";
const NOT_FOUND = 404;
/** The content type of the errors of the API (RFC 9457). */
const PROBLEM_TYPE = "application/problem+json";
/** How long one page or request may take. */
const TIMEOUT_MS = 20_000;
/** How long a page may still report refusals after it loaded. */
const SETTLE_MS = 1_500;
/** An address typed into the email field to see that it takes input. Never sent. */
const TYPED = "csp-check@example.com";

type Result = "PASS" | "FAIL" | "SKIP";
const results: Result[] = [];

function report(result: Result, name: string, detail = ""): void {
  results.push(result);
  console.log(`${result} ${name}${detail ? `: ${detail}` : ""}`);
}

function directive(policy: string, name: string): string[] {
  const found = policy.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
  return found ? found.split(/\s+/).slice(1) : [];
}

/** All Content-Security-Policy headers of an answer. fetch joins repeated headers with ", ". */
async function policies(url: string): Promise<{ status: number; type: string; policies: string[] }> {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  await response.body?.cancel();
  const header = response.headers.get(CSP);
  return { status: response.status, type: response.headers.get("content-type") ?? "", policies: header ? header.split(/,\s*/) : [] };
}

function widgetBase(app: URL): string {
  const platform = new URL(app.origin);
  platform.hostname = platform.hostname.replace(/^app\./, "");
  return `${platform.protocol}//widget.${platform.host}`;
}

async function checkHeaders(base: string): Promise<void> {
  const first = await policies(`${base}${SIGN_IN}`);
  if (first.policies.length !== 1) {
    report("FAIL", "one policy on sign-in", `${first.policies.length} Content-Security-Policy headers (status ${first.status})`);
    return;
  }
  report("PASS", "one policy on sign-in");
  const scripts = directive(first.policies[0], "script-src");
  const nonce = scripts.find((source) => /^'nonce-[^']+'$/.test(source));
  const forbidden = scripts.filter((source) => source === "'unsafe-inline'" || source === "'unsafe-eval'");
  if (nonce && scripts.includes("'strict-dynamic'") && forbidden.length === 0) report("PASS", "script-src with a nonce and 'strict-dynamic'", scripts.join(" "));
  else report("FAIL", "script-src with a nonce and 'strict-dynamic'", scripts.join(" ") || "no script-src");

  // Workers fall back to script-src, where 'strict-dynamic' ignores 'self': the service worker of the work pages needs it.
  const workers = directive(first.policies[0], "worker-src");
  if (workers.includes("'self'")) report("PASS", "worker-src allows our own workers", workers.join(" "));
  else report("FAIL", "worker-src allows our own workers", workers.join(" ") || "no worker-src");

  const second = await policies(`${base}${SIGN_IN}`);
  const again = directive(second.policies[0] ?? "", "script-src").find((source) => source.startsWith("'nonce-"));
  if (nonce && again && again !== nonce) report("PASS", "a new nonce for each request");
  else report("FAIL", "a new nonce for each request", `${nonce ?? "none"} then ${again ?? "none"}`);
}

/** Opens a page and gathers every refusal of the policy, from the console and from the violation events. */
async function openPage(browser: Browser, url: string) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Refused to")) refused.push(message.text());
  });
  const response = await page.goto(url, { timeout: TIMEOUT_MS, waitUntil: "load" });
  await page.waitForTimeout(SETTLE_MS);
  const refusals = async () => [...refused, ...(await page.evaluate(() => (window as unknown as { violations: string[] }).violations))];
  const started = () => page.evaluate(() => Boolean((window as unknown as { next?: { router?: unknown } }).next?.router));
  return { page, context, status: response?.status() ?? 0, refusals, started };
}

async function checkPages(base: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const signIn = await openPage(browser, `${base}${SIGN_IN}`);
    const email = signIn.page.getByLabel("Email");
    await email.fill(TYPED, { timeout: TIMEOUT_MS });
    const typed = (await email.inputValue()) === TYPED;
    const refusedOnSignIn = await signIn.refusals();
    if (refusedOnSignIn.length === 0) report("PASS", "sign-in loads with nothing refused");
    else report("FAIL", "sign-in loads with nothing refused", refusedOnSignIn.join(" | "));
    if (typed && (await signIn.started())) report("PASS", "sign-in form takes input and its scripts run");
    else report("FAIL", "sign-in form takes input and its scripts run", typed ? "the scripts of Next.js did not start" : "typing into Email did not work");
    await signIn.context.close();

    const unknown = await openPage(browser, `${base}${UNKNOWN}`);
    const refusedOnUnknown = await unknown.refusals();
    if (unknown.status === NOT_FOUND && refusedOnUnknown.length === 0 && (await unknown.started())) report("PASS", "unknown address: 404 with nothing refused");
    else report("FAIL", "unknown address: 404 with nothing refused", `status ${unknown.status}; ${refusedOnUnknown.join(" | ") || "scripts did not start"}`);
    await unknown.context.close();
  } finally {
    await browser.close();
  }
}

async function checkHealth(base: string): Promise<void> {
  try {
    const response = await fetch(`${base}${HEALTH}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await response.json()) as { status?: string };
    if (response.ok && body.status === "ok") report("PASS", "/health answers ok");
    else report("FAIL", "/health answers ok", `status ${response.status}, ${JSON.stringify(body)}`);
  } catch (error) {
    report("FAIL", "/health answers ok", String(error));
  }
}

/** The chat page without a key answers with its own policy, which lets no website frame it (#218). */
async function checkFrame(widget: string): Promise<void> {
  let answer: Awaited<ReturnType<typeof policies>>;
  try {
    answer = await policies(`${widget}${FRAME}`);
  } catch (error) {
    report("SKIP", "chat page keeps only its own policy", `${widget}${FRAME} cannot be reached: ${String(error)}`);
    return;
  }
  // With no widget keys set the widget host answers every path with the plain 404 of the API (hostRefusal in
  // src/modules/conversations/widget.ts), and there is no chat page to check.
  if (answer.status === NOT_FOUND && answer.type.startsWith(PROBLEM_TYPE)) {
    report("SKIP", "chat page keeps only its own policy", `${widget}${FRAME} answers 404 without a page: the widget is switched off here`);
    return;
  }
  const [policy] = answer.policies;
  if (answer.policies.length === 1 && policy.includes("default-src 'none'") && policy.includes("frame-ancestors") && !policy.includes("'nonce-"))
    report("PASS", "chat page keeps only its own policy", policy);
  else report("FAIL", "chat page keeps only its own policy", `status ${answer.status}, ${answer.policies.length} policies: ${answer.policies.join(" || ")}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const widgetAt = args.indexOf("--widget");
  const widgetArg = widgetAt >= 0 ? args.splice(widgetAt, 2)[1] : undefined;
  if (!args[0]) {
    console.error("Usage: npx tsx scripts/csp-check.ts <app URL> [--widget <widget URL>]");
    process.exit(2);
  }
  const app = new URL(args[0]);
  const base = app.origin;
  const widget = widgetArg ? new URL(widgetArg).origin : widgetBase(app);
  console.log(`Checking ${base} (widget ${widget})`);
  await checkHeaders(base);
  await checkPages(base);
  await checkHealth(base);
  await checkFrame(widget);
  const failed = results.filter((result) => result === "FAIL").length;
  console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => {
  console.error("FAIL the check itself stopped:", error);
  process.exit(1);
});
