import { execFileSync } from "node:child_process";
import { expect, test, type Browser } from "@playwright/test";
import { REAL_URL } from "./ports";

// MVP-I2, done when 2, with the real server: each role opens the pages of its permissions and no other, and is refused
// each operation it may not use, called directly by its stored hash. The roles and their permissions come from the
// permissions table (docs/api/permissions.md), which e2e/setup/roles-company.ts reads.

const REAL = REAL_URL;
const NOT_FOUND = "This no longer exists, or you have no access.";
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };

type Setup = {
  slug: string;
  other: { slug: string; cookie: string };
  customers: { own: string; other: string };
  roles: Record<string, { cookie: string; pages: { href: string; allowed: boolean }[]; forbidden: { hash: string; name: string; variables: Record<string, unknown> }[] }>;
};

const ROLES = ["Owner", "Admin", "Operations", "Finance", "HR", "Specialist"];
let setup: Setup;

test.beforeAll(() => {
  setup = JSON.parse(execFileSync("npx", ["tsx", "e2e/setup/roles-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Setup;
});

async function signedIn(browser: Browser, role: string, cookie = setup.roles[role]?.cookie) {
  const context = await browser.newContext({ baseURL: REAL });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  return context;
}

// MVP-I2, done when 3: both companies are open in two browsers, and no page shows a record of the other.
test("two companies open at once in two browsers never show each other's records", async ({ browser }) => {
  test.setTimeout(120_000);
  const first = await (await signedIn(browser, "Owner")).newPage();
  const second = await (await signedIn(browser, "", setup.other.cookie)).newPage();
  for (const [page, own, slug, otherSlug, foreign] of [
    [first, setup.customers.own, setup.slug, setup.other.slug, setup.customers.other],
    [second, setup.customers.other, setup.other.slug, setup.slug, setup.customers.own],
  ] as const) {
    await page.goto(`/t/${slug}/customers`);
    await expect(page.getByText(own).first()).toBeVisible();
    await expect(page.getByText(foreign)).toHaveCount(0);
    await page.goto(`/t/${slug}/customers?search=${encodeURIComponent(foreign)}`);
    await expect(page.getByText(foreign)).toHaveCount(0);
    // The address of the other company shows "not found" to a signed-in person.
    for (const path of ["", "/customers", "/orders", "/invoices", "/team/members"]) {
      const answer = await page.goto(`/t/${otherSlug}${path}`);
      expect(answer?.status(), `${slug} should not open /t/${otherSlug}${path}`).toBe(404);
    }
  }
  await first.context().close();
  await second.context().close();
});

for (const role of ROLES) {
  test(`${role} opens the pages of its permissions and no other`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await signedIn(browser, role);
    const page = await context.newPage();
    for (const { href, allowed } of setup.roles[role].pages) {
      await page.goto(href);
      if (allowed) await expect(page.getByText(NOT_FOUND), `${role} should open ${href}`).toHaveCount(0);
      else await expect(page.getByText(NOT_FOUND), `${role} should not open ${href}`).toBeVisible();
    }
    await context.close();
  });

  test(`${role} is refused every operation it may not use, called directly`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await signedIn(browser, role);
    for (const operation of setup.roles[role].forbidden) {
      const answer = await context.request.post(`/t/${setup.slug}/graphql`, {
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        data: { operationName: operation.name, variables: operation.variables, extensions: { persistedQuery: { version: 1, sha256Hash: operation.hash } } },
      });
      const body = (await answer.json()) as { errors?: { extensions?: { code?: string } }[] };
      const codes = body.errors?.map((error) => error.extensions?.code) ?? [];
      expect(codes, `${role} should be refused ${operation.name}`).toContain("FORBIDDEN");
    }
    // Owner and Admin may use every operation of our pages; the other roles have some they may not.
    if (!["Owner", "Admin"].includes(role)) expect(setup.roles[role].forbidden.length).toBeGreaterThan(0);
    await context.close();
  });
}
