import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";

// PILOT-F4.5: the page of a quote link on the host of the company, with the mock portal. A token `fresh-….alpha`
// opens a new open quote of alpha (src/mocks/portal.ts), so each test answers its own quote. The customer reads and
// answers without JavaScript (done when 3); axe runs with it.

const WIDTHS = [1280, 390];

/** The page of a quote on the host of alpha, beside the host of the mock. */
function quoteUrl(token: string): string {
  const base = new URL(test.info().project.use.baseURL!);
  return `${base.protocol}//alpha.${base.host}/q/${token}`;
}

/**
 * The name of alpha that the page shows, read from its title "Quote <number> from <name>". Other specs save a brand
 * name in the shared mock (brand.spec), so the name is not written here.
 */
async function companyOfTitle(page: Page): Promise<string> {
  await expect(page).toHaveTitle(/^Quote Q-210 from .+$/);
  return (await page.title()).replace(/^Quote Q-210 from /, "");
}

const fresh = () => `fresh-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}.alpha`;

/** Nothing on the page scrolls sideways. */
async function fitsWidth(page: Page) {
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
  expect(widths.page).toBeLessThanOrEqual(widths.view);
}

for (const width of WIDTHS) {
  test.describe(`without JavaScript, at ${width} px`, () => {
    test.use({ javaScriptEnabled: false, viewport: { width, height: 844 } });

    test("the customer reads the quote, is told a name is needed, and accepts it with the name", async ({ page }) => {
      await page.goto(quoteUrl(fresh()));
      const company = await companyOfTitle(page);
      await expect(page.getByRole("heading", { name: "Your quote", level: 1 })).toBeVisible();
      const lines = page.getByRole("table", { name: "Lines of quote Q-210" });
      await expect(lines.getByRole("row")).toHaveCount(3);
      await expect(lines.getByRole("row", { name: /Drain cleaning, 2 visits/ })).toContainText("$220.00");
      await expect(page.getByText("$561.00", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", /^data:application\/pdf/);
      // What the name means stands right above the button.
      const accept = page.getByRole("region", { name: "Accept the quote" });
      await expect(accept.getByLabel("Type your name to sign")).toHaveAccessibleDescription(/you sign this quote\. You agree to the work and the total of \$561\.00\./);
      await fitsWidth(page);

      // Only spaces: the browser sends it, the server refuses it, and the page says why at the form.
      await accept.getByLabel("Type your name to sign").fill("   ");
      await accept.getByRole("button", { name: "Accept quote" }).click();
      await expect(page).toHaveURL(/\?form=accept&refused=required#accept$/);
      await expect(page.getByRole("region", { name: "Accept the quote" }).getByText("Type your name to accept the quote.")).toBeVisible();

      await page.getByRole("region", { name: "Accept the quote" }).getByLabel("Type your name to sign").fill("Maria Perez");
      await page.getByRole("region", { name: "Accept the quote" }).getByRole("button", { name: "Accept quote" }).click();
      await expect(page.getByText(/^You accepted this quote on .+, signed by Maria Perez\.$/)).toBeVisible();
      await expect(page.getByText(`What happens next: ${company} plans the visit with you and gets in touch about a time.`)).toBeVisible();
      await expect(page.getByRole("button", { name: "Accept quote" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
    });

    test("the customer declines with a reason, and the page says whom to call", async ({ page }) => {
      await page.goto(quoteUrl(fresh()));
      const company = await companyOfTitle(page);
      const decline = page.getByRole("region", { name: "Decline the quote" });
      await decline.getByLabel("Reason (optional)").fill("Too expensive for now.");
      await decline.getByRole("button", { name: "Decline quote" }).click();
      await expect(page.getByText(`You declined this quote. If you change your mind, call ${company}.`)).toBeVisible();
      await expect(page.getByRole("region", { name: "Decline the quote" })).toHaveCount(0);
      // With the text and in the footer.
      await expect(page.getByRole("main").getByRole("link", { name: "Call (206) 555-0142" })).toHaveAttribute("href", "tel:+12065550142");
    });
  });
}

test("a declined, expired or withdrawn quote says so and shows the phone of the company, without JavaScript at 390 px", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  await page.goto(quoteUrl(fresh()));
  const company = await companyOfTitle(page);
  const name = company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const endings = {
    "declined.alpha": `You declined this quote. If you change your mind, call ${company}.`,
    "expired.alpha": new RegExp(`^This quote ended on .+\\. For a new quote, call ${name}\\.$`),
    "withdrawn.alpha": `${company} withdrew this quote. For questions, call them.`,
  };
  for (const [token, text] of Object.entries(endings)) {
    await page.goto(quoteUrl(token));
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Call (206) 555-0142" })).toHaveAttribute("href", "tel:+12065550142");
    await expect(page.getByRole("region", { name: "Accept the quote" })).toHaveCount(0);
  }
  await page.close();
});

test("a link that opens no quote says so, with the company", async ({ page }) => {
  await page.goto(quoteUrl(fresh()));
  const company = await companyOfTitle(page);
  await page.goto(quoteUrl("unknown.alpha"));
  await expect(page.getByRole("heading", { name: "This link does not open a quote" })).toBeVisible();
  await expect(page.getByText(`Ask ${company} for a new link.`, { exact: false })).toBeVisible();
});

for (const width of WIDTHS) {
  test(`the open and the accepted quote have no axe errors at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(quoteUrl(fresh()));
    await expect(page.getByRole("heading", { name: "Your quote" })).toBeVisible();
    await expectNoAxeErrors(page);
    await page.goto(quoteUrl("accepted.alpha"));
    await expect(page.getByText(/^You accepted this quote/)).toBeVisible();
    await expectNoAxeErrors(page);
  });
}
