// Global setup of playwright.config.ts (#44, #93). A dev server compiles each page on its first request. On a busy CI
// runner a cold page took longer than its test, and a test that had already changed the mock could not pass on retry.
// So every page of src/app is asked for once before the tests, signed in as the owner of the example company. So is
// every route handler, such as the GraphQL endpoints and the mock files that the pages call from the browser: cold, they
// took the first tests of a job past their time (brand.spec and account.spec, the first files of e2e-mock (3)).
// A failure here is not a test failure: the test of that page reports it.
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { MOCK_URL } from "../ports";

const APP_DIR = "src/app";
/** The example company of the mock (src/mocks/fixtures.ts). */
const COMPANY = "alpha";
/** Any id: a page with an unknown id still compiles, and then answers "not found". */
const ANY_ID = "00000000-0000-7000-8000-000000000000";
/** Compiling one page on a busy CI runner takes up to this long. */
const PAGE_COMPILE_MS = 120_000;
/** Pages compiled at the same time: more would slow each down without saving time on a runner with few cores. */
const PARALLEL = 3;

/** The addresses of all pages: src/app/t/[slug]/orders/[id]/page.tsx becomes /t/alpha/orders/<id>. */
export function pageAddresses(dir = APP_DIR): string[] {
  return addressesOf("page.tsx", dir);
}

/** The addresses of all route handlers: src/app/mock/files/[id]/route.ts becomes /mock/files/<id>. */
export function routeAddresses(dir = APP_DIR): string[] {
  return addressesOf("route.ts", dir);
}

function addressesOf(file: string, dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(current, entry.name));
      else if (entry.name === file) found.push(relative(dir, current));
    }
  };
  walk(dir);
  return found
    .map((path) =>
      path
        .split(sep)
        .filter((part) => part && !/^\(.*\)$/.test(part))
        .map((part) => (part === "[slug]" ? COMPANY : /^\[.+\]$/.test(part) ? ANY_ID : part))
        .join("/"),
    )
    .map((path) => `/${path}`)
    .sort();
}

/** The session cookie of the owner, as e2e/helpers.ts signs in. */
async function ownerCookie(): Promise<string> {
  const answer = await fetch(`${MOCK_URL}/mock/session`, {
    method: "POST",
    body: new URLSearchParams({ role: "Owner", next: `/t/${COMPANY}` }),
    redirect: "manual",
    signal: AbortSignal.timeout(PAGE_COMPILE_MS),
  });
  return answer.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

export default async function warmUp() {
  const cookie = await ownerCookie().catch(() => "");
  // A route is asked with OPTIONS: that compiles it without running its GET or POST, so nothing changes in the mock.
  const queue = [...pageAddresses().map((path) => ({ path, method: "GET" })), ...routeAddresses().map((path) => ({ path, method: "OPTIONS" }))];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const answer = await fetch(`${MOCK_URL}${next.path}`, { method: next.method, headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(PAGE_COMPILE_MS) }).catch(() => undefined);
      // A stream, such as that of the chat widget, would hold its connection open.
      await answer?.body?.cancel().catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
}
