import { execFileSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { expect, test, type Browser } from "@playwright/test";

// The release gate for the sign-in of customers to the portal of a company (PILOT-B7): the REST paths on the host of the
// company, on the production build with the real database, the worker and Mailpit. The pages come with PILOT-F6; until
// then the spec calls the paths as those pages will, and reads the result in the tables (e2e/setup/portal-company.ts).

/** The real server of the integration project in playwright.config.ts. */
const REAL_PORT = 3001;
/** The web API of Mailpit in compose.yaml. */
const MAILPIT = "http://localhost:8025";
/** How long an email may take: the worker sends it in its next round, about every second. */
const MAIL_WAIT_MS = 20_000;
/** The version of the terms that the page sends with a confirmation. */
const TERMS = "2026-12-01";
/** The cookies of the portal, as PORTAL_SESSION_COOKIE and PORTAL_BROWSER_COOKIE in src/modules/portal/rules.ts. */
const SESSION_COOKIE = "__Host-portal-session";
const BROWSER_COOKIE = "__Host-portal-browser";
/** The sign-in page that the link of the email opens, as SIGN_IN_PAGE in src/platform/links/paths.ts. */
const SIGN_IN_PAGE = "/sign-in";

type Answer = { status: number; body: Record<string, unknown> | null; cookies: Map<string, string> };

/**
 * One address per test, as the address of a client behind the load balancer (X-Forwarded-For, TRUSTED_PROXIES=1 in
 * .env.example), so the limits per IP of earlier runs on the same database do not count.
 */
const clientAddress = () => `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;

/**
 * A POST to the real server with the given Host. Node does not resolve `{slug}.localhost` everywhere, so the request
 * goes to localhost with the host of the company in its header, as the load balancer passes it. The cookies are sent
 * by hand: their names start with __Host-, which needs Secure, and the server runs on http.
 */
function post(host: string, path: string, body: unknown, options: { cookies?: Record<string, string>; ip: string; origin?: string }): Promise<Answer> {
  const cookie = Object.entries(options.cookies ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new Promise((resolve, reject) => {
    const sent = httpRequest(
      {
        host: "localhost",
        port: REAL_PORT,
        path,
        method: "POST",
        headers: {
          host,
          "content-type": "application/json",
          "x-forwarded-for": options.ip,
          ...(cookie ? { cookie } : {}),
          ...(options.origin ? { origin: options.origin } : {}),
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (text += chunk));
        response.on("end", () => {
          const cookies = new Map<string, string>();
          for (const line of response.headers["set-cookie"] ?? []) cookies.set(line.slice(0, line.indexOf("=")), line);
          resolve({ status: response.statusCode!, body: text ? (JSON.parse(text) as Record<string, unknown>) : null, cookies });
        });
      },
    );
    sent.on("error", reject);
    sent.end(JSON.stringify(body));
  });
}

/** The value of a cookie that an answer sets. */
const valueOf = (answer: Answer, name: string) => {
  const line = answer.cookies.get(name);
  return line ? line.slice(name.length + 1, line.indexOf(";")) : undefined;
};

/** The ids of the emails to this address in Mailpit now. */
async function mailIds(to: string): Promise<Set<string>> {
  const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  return new Set(((await search.json()) as { messages: { ID: string }[] }).messages.map((message) => message.ID));
}

/** The newest email to this address in Mailpit, with its subject and text. Waits until it is there. */
async function mailTo(to: string, after: Set<string> = new Set()): Promise<{ id: string; subject: string; text: string }> {
  let found: { id: string; subject: string; text: string } | null = null;
  await expect
    .poll(
      async () => {
        const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
        const fresh = messages.find((message) => !after.has(message.ID));
        if (!fresh) return false;
        const { Text } = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as { Text: string };
        found = { id: fresh.ID, subject: fresh.Subject, text: Text };
        return true;
      },
      { timeout: MAIL_WAIT_MS, message: `No new email to ${to}` },
    )
    .toBe(true);
  return found!;
}

/** The sign-in email: the token of its link, from the fragment, and the code of its subject. */
function signInOf(mail: { subject: string; text: string }, host: string) {
  const link = new URL(mail.text.match(/https?:\/\/\S+/)![0]);
  expect(link.host).toBe(host);
  expect(link.pathname).toBe(SIGN_IN_PAGE);
  // The token is in the fragment only, which a browser never sends to a server (review of #662).
  expect(link.search).toBe("");
  return { token: link.hash.slice(1), code: mail.subject.match(/(\d{6})$/)![1] };
}

type Portal = { slug: string; company: string; cookie: string; customer: { name: string; email: string }; coded: { name: string; email: string } };

function setup(...args: string[]) {
  const output = execFileSync("npx", ["tsx", "e2e/setup/portal-company.ts", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(output.trim().split("\n").at(-1)!) as Record<string, unknown>;
}

test.describe("@release-gate the sign-in of customers to the portal", () => {
  let portal: Portal;
  let host: string;
  test.beforeAll(() => {
    portal = setup() as unknown as Portal;
    host = `${portal.slug}.localhost:${REAL_PORT}`;
  });

  test("@release-gate a known customer signs in with the link of the email and signs out", async () => {
    const ip = clientAddress();
    const { email } = portal.customer;
    const asked = await post(host, "/auth/magic-link", { email }, { ip });
    expect(asked.status).toBe(202);
    expect(asked.cookies.get(BROWSER_COOKIE)).toMatch(/; HttpOnly/i);
    const { token } = signInOf(await mailTo(email), host);

    const signedIn = await post(host, "/auth/magic-link/confirm", { token, terms_version: TERMS }, { ip });
    expect(signedIn).toMatchObject({ status: 200, body: { status: "signed_in" } });
    const session = signedIn.cookies.get(SESSION_COOKIE)!;
    for (const attribute of [/; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i, /; Path=\//i]) expect(session).toMatch(attribute);
    expect(session).not.toMatch(/; Domain=/i);
    expect(setup("sessions", portal.slug, email)).toEqual({ open: 1 });

    // The link works once.
    expect(await post(host, "/auth/magic-link/confirm", { token, terms_version: TERMS }, { ip })).toMatchObject({ status: 400, body: { reason: "code_invalid" } });

    const out = await post(host, "/auth/sign-out", {}, { ip, cookies: { [SESSION_COOKIE]: valueOf(signedIn, SESSION_COOKIE)! } });
    expect(out.status).toBe(204);
    expect(out.cookies.get(SESSION_COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
    expect(setup("sessions", portal.slug, email)).toEqual({ open: 0 });
  });

  test("@release-gate the code of the email works only in the browser that asked for it", async () => {
    const ip = clientAddress();
    // A customer of its own: each address gets at most ADDRESS_EMAILS_PER_HOUR emails, also over retries.
    const { email } = portal.coded;
    const before = await mailIds(email);
    const asked = await post(host, "/auth/magic-link", { email }, { ip });
    expect(asked.status).toBe(202);
    const browser = valueOf(asked, BROWSER_COOKIE)!;
    const { code } = signInOf(await mailTo(email, before), host);

    const elsewhere = await post(host, "/auth/magic-link/confirm", { email, code, terms_version: TERMS }, { ip });
    expect(elsewhere).toMatchObject({ status: 400, body: { reason: "code_invalid" } });
    const here = await post(host, "/auth/magic-link/confirm", { email, code, terms_version: TERMS }, { ip, cookies: { [BROWSER_COOKIE]: browser } });
    expect(here).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(valueOf(here, SESSION_COOKIE)).toBeTruthy();
  });

  test("@release-gate a new customer gives a name and becomes a customer of the company", async () => {
    const ip = clientAddress();
    const email = `nia-new-${Date.now().toString(36)}@company.example`;
    const name = `Nia New ${Date.now().toString(36)}`;
    expect((await post(host, "/auth/magic-link", { email }, { ip })).status).toBe(202);
    const { token } = signInOf(await mailTo(email), host);

    // Without a name the link stays valid.
    const nameless = await post(host, "/auth/magic-link/confirm", { token, terms_version: TERMS }, { ip });
    expect(nameless).toMatchObject({ status: 400, body: { code: "VALIDATION", errors: [{ field: "display_name" }] } });
    const signedIn = await post(host, "/auth/magic-link/confirm", { token, terms_version: TERMS, display_name: name }, { ip });
    expect(signedIn).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(setup("customer", portal.slug, email)).toEqual({ name });
  });

  test("@release-gate the sign-in paths answer only on the host of an active company, and only to its own pages", async () => {
    const ip = clientAddress();
    const { email } = portal.customer;
    expect((await post(`localhost:${REAL_PORT}`, "/auth/magic-link", { email }, { ip })).status).toBe(404);
    expect((await post(`widget.localhost:${REAL_PORT}`, "/auth/magic-link", { email }, { ip })).status).toBe(404);
    expect((await post(`no-such-company-${Date.now().toString(36)}.localhost:${REAL_PORT}`, "/auth/magic-link", { email }, { ip })).status).toBe(404);
    const foreign = await post(host, "/auth/magic-link", { email }, { ip, origin: "http://localhost:4174" });
    expect(foreign).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
  });
});

/** The session cookie of staff, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const STAFF_SESSION_COOKIE = "__Host-session";

/** A browser with the owner's session on the staff pages of the real server. __Host- needs Secure and Path=/. */
async function asOwner(browser: Browser, cookie: string) {
  const context = await browser.newContext({ baseURL: `http://localhost:${REAL_PORT}` });
  await context.addCookies([{ name: STAFF_SESSION_COOKIE, value: cookie, domain: "localhost", path: "/", secure: true }]);
  return context.newPage();
}

// PILOT-I3 (#460), done when 2 in part: the customer side against Mailpit, on the production build. A customer that the
// office imported signs in to the portal with the emailed link, and the login joins that customer. The change seen on
// both sides is in src/modules/portal/portal.test.ts until the portal pages (PILOT-F6) store their operations. First
// booking, late cancelling and the area wait for PILOT-B6, and the SMS answer for PILOT-B8.
test.describe("the customer side", () => {
  test("a customer imported by the office signs in with the emailed link and becomes that customer", async ({ browser }) => {
    test.setTimeout(120_000);
    const portal = setup() as unknown as Portal;
    const host = `${portal.slug}.localhost:${REAL_PORT}`;
    const stamp = Date.now().toString(36);
    const name = `Ivy Imported ${stamp}`;
    const email = `ivy-${stamp}@company.example`;

    // The office imports the customer from a file, through the page and the worker.
    const page = await asOwner(browser, portal.cookie);
    await page.goto(`/t/${portal.slug}/customers`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Import customers" }).click();
    await page.getByLabel("Choose a CSV file").setInputFiles({ name: "customers.csv", mimeType: "text/csv", buffer: Buffer.from(`Name,Email\r\n${name},${email}\r\n`) });
    await page.getByRole("button", { name: "Show preview" }).click();
    await page.getByRole("button", { name: "Import 1 rows" }).click();
    await page.waitForURL(/\/customers\/import\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("region", { name: "Result" }).getByRole("definition").first()).toHaveText("1", { timeout: 30_000 });

    // The email comes from the company, with a code and a link to the portal of the company.
    const ip = clientAddress();
    expect((await post(host, "/auth/magic-link", { email }, { ip })).status).toBe(202);
    const mail = await mailTo(email);
    expect(mail.subject).toBe(`Your code for ${portal.company}: ${mail.subject.slice(-6)}`);
    expect(mail.text).toContain(`to sign in to ${portal.company}`);
    const { token } = signInOf(mail, host);

    // No name is asked: the login joins the imported customer and keeps its name.
    const signedIn = await post(host, "/auth/magic-link/confirm", { token, terms_version: TERMS }, { ip });
    expect(signedIn).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(setup("customer", portal.slug, email)).toEqual({ name });
    expect(setup("sessions", portal.slug, email)).toEqual({ open: 1 });
    await page.context().close();
  });
});
