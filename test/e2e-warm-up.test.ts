import { afterEach, describe, expect, it, vi } from "vitest";
import warmUp, { pageAddresses, routeAddresses } from "../e2e/setup/warm-up";

// The warm-up of the mock server (e2e/setup/warm-up.ts): the first tests of a job timed out while the dev server compiled
// the route handlers that their pages call from the browser (brand.spec and account.spec in e2e-mock (3)).

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the warm-up of the mock server", () => {
  it("knows the route handlers the pages call, such as the GraphQL endpoints and the mock files", () => {
    const routes = routeAddresses();
    expect(routes).toEqual(expect.arrayContaining(["/t/alpha/graphql", "/account/graphql", "/mock/files/00000000-0000-7000-8000-000000000000"]));
    expect(routes.some((path) => path.endsWith("/route"))).toBe(false);
    expect(pageAddresses()).toContain("/t/alpha/settings/brand");
  });

  it("asks every page with GET and every route with OPTIONS, which runs none of their handlers", async () => {
    const asked: { path: string; method: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        asked.push({ path: new URL(url).pathname, method: init?.method ?? "GET" });
        return new Response(null, { status: 204 });
      }),
    );
    await warmUp();
    const methodOf = (path: string) => asked.find((entry) => entry.path === path && entry.method !== "POST")?.method;
    expect(methodOf("/t/alpha/settings/brand")).toBe("GET");
    expect(methodOf("/t/alpha/graphql")).toBe("OPTIONS");
    expect(methodOf("/mock/files/00000000-0000-7000-8000-000000000000")).toBe("OPTIONS");
    // Only the sign-in of the owner is a POST.
    expect(asked.filter((entry) => entry.method === "POST").map((entry) => entry.path)).toEqual(["/mock/session"]);
  });
});
