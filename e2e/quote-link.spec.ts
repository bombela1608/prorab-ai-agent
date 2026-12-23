import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";

// PILOT-F4.5 (#424): the quote of a link at {slug}.<platform>/q/<token>, with the mock API (MOCK_API=1). The customer
// opens it without signing in and without JavaScript, reads it, and accepts with the typed name or declines with a
// reason. Each test sends a quote of its own in alpha through the staff API of the mock, so the example quotes stay
// as the other specs expect them.

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

/** Sends a new quote of 2 × $125.00 to the first customer of alpha as the owner, and returns its link. */
async function sentQuoteLink(request: APIRequestContext): Promise<string> {
  expect(
    (
      await request.post("/mock/session", {
        form: { role: "Owner", next: "/t/alpha" },
        maxRedirects: 0,
      })
    ).status(),
  ).toBe(303);
  const run = async (query: string, variables: Record<string, unknown> = {}) => {
    const answer = await request.post("/t/alpha/graphql", {
      data: { query, variables },
      headers: { "Idempotency-Key": randomUUID() },
    });
    const body = (await answer.json()) as {
      data: Record<string, unknown>;
      errors?: unknown[];
    };
    expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
    return body.data as Record<
      string,
      {
        nodes?: { id: string }[];
        quote?: { id: string; publicUrl: string | null };
        errors?: unknown[];
      }
    >;
  };
  const start = await run(
    "{ customers(first: 1) { nodes { id } } locations(first: 1) { nodes { id } } catalogItems(first: 1, kind: SERVICE) { nodes { id } } }",
  );
  const input = {
    customerId: start.customers.nodes![0].id,
    locationId: start.locations.nodes![0].id,
    lines: [
      {
        catalogItemId: start.catalogItems.nodes![0].id,
        description: "Gutter cleaning",
        quantity: "2",
        unitPrice: { amount: "12500", currency: "USD" },
      },
    ],
  };
  const saved = await run("mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } errors { message } } }", { input });
  const id = saved.quoteSave.quote!.id;
  const sent = await run("mutation($id: ID!) { quoteSubmit(id: $id) { quote { id publicUrl } errors { message } } }", { id });
  expect(sent.quoteSubmit.errors).toEqual([]);
  return sent.quoteSubmit.quote!.publicUrl!;
}

const acceptForm = (page: Page) => page.getByRole("form", { name: "Accept the quote" });

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const [size, viewport] of [
    ["a phone", PHONE],
    ["a computer", DESKTOP],
  ] as const) {
    test(`on ${size}, the customer reads the quote without JavaScript and accepts it with their name`, async ({ page, request }) => {
      await page.setViewportSize(viewport);
      const link = await sentQuoteLink(request);
      expect(new URL(link).hostname).toBe("alpha.localhost");
      await page.goto(link);
      await expect(page.getByRole("heading", { name: "Your quote", level: 1 })).toBeVisible();
      await expect(page.getByTestId("portal-band")).toContainText("Alpha Home Services LLC");
      await expect(page.getByText(/^Alpha Home Services LLC · Q-\d+$/)).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: "Gutter cleaning" })).toContainText("2 × $125.00 = $250.00");
      await expect(page.getByText("$250.00", { exact: true })).toBeVisible();
      await expect(page.getByTestId("quote-total")).toHaveText(/^\$\d+\.\d{2}$/);
      await expect(page.getByText(/^Valid until \w+ \d+, \d{4}\.$/)).toBeVisible();
      // The text above the button says what the typed name means.
      await expect(page.getByLabel("Type your name to sign")).toHaveAccessibleDescription(/Typing your name here is your signature/);

      // A name of spaces only is refused by the server, and the page says why.
      await page.getByLabel("Type your name to sign").fill("   ");
      await acceptForm(page).getByRole("button", { name: "Accept quote" }).click();
      await expect(page.getByRole("alert")).toHaveText("Type your name to accept the quote.");

      await page.getByLabel("Type your name to sign").fill("Laura Hill");
      await acceptForm(page).getByRole("button", { name: "Accept quote" }).click();
      await expect(page.getByText("You accepted this quote")).toBeVisible();
      await expect(page.getByText(/^Signed by Laura Hill on \w+ \d+, \d{4}\.$/)).toBeVisible();
      await expect(page.getByRole("heading", { name: "What happens next" })).toBeVisible();
      await expect(acceptForm(page)).toHaveCount(0);
    });
  }

  test("the customer declines the quote with a reason, without JavaScript", async ({ page, request }) => {
    await page.setViewportSize(PHONE);
    await page.goto(await sentQuoteLink(request));
    await page.getByText("Decline", { exact: true }).click();
    const form = page.getByRole("form", { name: "Decline the quote" });
    await form.getByLabel("Reason").fill("We found someone closer.");
    await form.getByRole("button", { name: "Decline quote" }).click();
    await expect(page.getByText("You declined this quote")).toBeVisible();
    await expect(acceptForm(page)).toHaveCount(0);
  });

  test("a link with a wrong token, or on the application host, opens no quote", async ({ page, request }) => {
    const link = new URL(await sentQuoteLink(request));
    await page.goto(`${link.origin}/q/mock.00000000-0000-7000-8000-000000000000`);
    await expect(
      page.getByRole("heading", {
        name: "This link doesn't open a quote",
        level: 1,
      }),
    ).toBeVisible();
    await expect(page.getByTestId("portal-band")).toContainText("Alpha Home Services LLC");
    // Only the host of a company has link pages.
    expect((await page.goto(link.pathname))!.status()).toBe(404);
  });
});

// Axe runs in the page, so these checks have JavaScript.
for (const [size, viewport] of [
  ["a phone", PHONE],
  ["a computer", DESKTOP],
] as const) {
  test(`on ${size}, the quote, its answers and a wrong link have no accessibility errors`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const link = await sentQuoteLink(request);
    await page.goto(link);
    await expectNoAxeErrors(page);
    await page.getByText("Decline", { exact: true }).click();
    await expectNoAxeErrors(page);
    await page.getByLabel("Type your name to sign").fill("Laura Hill");
    await acceptForm(page).getByRole("button", { name: "Accept quote" }).click();
    await expect(page.getByRole("heading", { name: "What happens next" })).toBeVisible();
    await expectNoAxeErrors(page);
    await page.goto(await sentQuoteLink(request));
    await page.getByText("Decline", { exact: true }).click();
    await page.getByRole("button", { name: "Decline quote" }).click();
    await expect(page.getByText("You declined this quote")).toBeVisible();
    await expectNoAxeErrors(page);
    await page.goto(`${new URL(link).origin}/q/mock.00000000-0000-7000-8000-000000000000`);
    await expectNoAxeErrors(page);
  });
}
