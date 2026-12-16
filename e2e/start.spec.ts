import { expect, test } from "@playwright/test";

test("the marketing page opens", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("health answers 200 when the database is reachable", async ({ request }) => {
  const answer = await request.get("/health");
  expect(answer.status()).toBe(200);
  expect(answer.headers()["x-request-id"]).toBeTruthy();
  expect(await answer.json()).toEqual({ status: "ok" });
});

test("a staff GraphQL operation answers UNAUTHENTICATED until sign-in exists", async ({ request }) => {
  const answer = await request.post("/t/alpha/graphql", { data: { query: "{ tenant { id } }" } });
  const body = await answer.json();
  expect(body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
  expect(body.errors[0].extensions.requestId).toBe(answer.headers()["x-request-id"]);
});
