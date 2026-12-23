import { expect, test } from "@playwright/test";

test("the root of the app opens sign-in, not a marketing page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/account\/sign-in$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("health answers 200 when the database is reachable", async ({ request }) => {
  const answer = await request.get("/health");
  expect(answer.status()).toBe(200);
  expect(answer.headers()["x-request-id"]).toBeTruthy();
  expect(await answer.json()).toEqual({ status: "ok", version: expect.any(String) });
});

test("a staff GraphQL operation without a session answers UNAUTHENTICATED", async ({ request }) => {
  const answer = await request.post("/t/alpha/graphql", { data: { query: "{ tenant { id } }" } });
  const body = await answer.json();
  expect(body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
  expect(body.errors[0].extensions.requestId).toBe(answer.headers()["x-request-id"]);
});
