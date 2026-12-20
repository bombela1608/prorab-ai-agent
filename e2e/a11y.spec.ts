import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { reactStarted, signIn } from "./helpers";

// The accessibility pass over the MVP pages (2026-12-20): axe at a desktop and a phone width. A new serious or
// critical problem fails here; moderate and minor ones are listed in an issue instead. Other specs check single
// pages more strictly with expectNoAxeErrors.

/** The impacts that fail the test. */
const BLOCKING = ["serious", "critical"];
/** WCAG 2.2 AA and the best practices of axe, such as landmarks. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;
/** How much of the HTML of a failing node the failure shows. */
const HTML_CHARS = 120;

/** A page, how to reach it, and who signs in for it. A detail page opens the first row of its list. */
interface Visit {
  name: string;
  path: string;
  role?: string;
  firstRowOf?: boolean;
}

const VISITS: Visit[] = [
  { name: "sign-in", path: "/account/sign-in" },
  { name: "sign-up", path: "/account/sign-up" },
  // The owner of alpha sees the setup steps on the start page; Operations sees today's visits there.
  { name: "get started", path: "/t/alpha", role: "Owner" },
  { name: "today", path: "/t/alpha", role: "Operations" },
  { name: "calendar", path: "/t/alpha/calendar", role: "Owner" },
  { name: "orders", path: "/t/alpha/orders", role: "Owner" },
  { name: "an order", path: "/t/alpha/orders", role: "Owner", firstRowOf: true },
  { name: "new order", path: "/t/alpha/orders/new", role: "Owner" },
  { name: "customers", path: "/t/alpha/customers", role: "Owner" },
  { name: "a customer", path: "/t/alpha/customers", role: "Owner", firstRowOf: true },
  { name: "invoices", path: "/t/alpha/invoices", role: "Owner" },
  { name: "an invoice", path: "/t/alpha/invoices", role: "Owner", firstRowOf: true },
  { name: "inbox", path: "/t/alpha/inbox", role: "Owner" },
  { name: "team", path: "/t/alpha/team/employees", role: "Owner" },
  { name: "account", path: "/account/me", role: "Owner" },
];

async function open(page: Page, visit: Visit) {
  if (visit.role) await signIn(page, visit.role, visit.path);
  else await page.goto(visit.path);
  await reactStarted(page);
  if (visit.firstRowOf) {
    const list = page.url();
    // The list is a table on a desktop and cards on a phone; the visible one names the row.
    await page.locator("table tbody th button:visible, ul li button:visible").first().click();
    await expect(page).not.toHaveURL(list);
    await reactStarted(page);
  }
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

async function blockingProblems(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return results.violations
    .filter((violation) => BLOCKING.includes(violation.impact ?? ""))
    .map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => `${node.target.join(" ")} ${node.html.slice(0, HTML_CHARS)}`).join(", ")}`);
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width < WIDTHS[0] ? PHONE_HEIGHT : DESKTOP_HEIGHT } });
    for (const visit of VISITS) {
      test(`${visit.name} has no serious or critical axe problem`, async ({ page }) => {
        await open(page, visit);
        expect(await blockingProblems(page)).toEqual([]);
      });
    }
  });
}
