import { afterEach, describe, expect, it, vi } from "vitest";
import { demoEnabled } from "./enabled";
import { isDemoCompanyPage } from "./paths";
import { signOutAndStartDemo, startDemo } from "./start";

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers });
}

describe("isDemoCompanyPage", () => {
  it("is true for the pages of the demo company only", () => {
    for (const path of ["/t/demo", "/t/demo/work", "/t/demo?x=1", "/t/demo#top"]) expect(isDemoCompanyPage(path), path).toBe(true);
    for (const path of ["/t/demo-old-20261220", "/t/demos", "/t/alpha", "/demo", "/account/companies"]) expect(isDemoCompanyPage(path), path).toBe(false);
  });
});

describe("demoEnabled on the server", () => {
  it("is on only with DEMO_ENABLED=true", () => {
    vi.stubEnv("MOCK_API", "0");
    expect(demoEnabled(new Headers(), () => ({ DEMO_ENABLED: true }))).toBe(true);
    expect(demoEnabled(new Headers(), () => ({ DEMO_ENABLED: false }))).toBe(false);
    expect(demoEnabled(new Headers())).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("startDemo", () => {
  it("returns the first page of the role", async () => {
    const fetch = vi.fn().mockResolvedValue(answer(200, { url: "/t/demo/work", expires_at: "2026-12-21T14:00:00Z" }));
    vi.stubGlobal("fetch", fetch);
    await expect(startDemo("specialist")).resolves.toEqual({ kind: "opened", url: "/t/demo/work" });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ role: "specialist" });
  });

  it("reads 409 signed_in, 404, 429 and other answers into the states of the page", async () => {
    const cases: [Response, unknown][] = [
      [answer(409, { code: "CONFLICT", reason: "signed_in" }), { kind: "signedIn" }],
      [answer(404, { code: "NOT_FOUND" }), { kind: "off" }],
      [answer(429, { code: "RATE_LIMITED" }, { "retry-after": "90" }), { kind: "tooMany", minutes: 2 }],
      [answer(409, { code: "CONFLICT", reason: "other" }), { kind: "failed" }],
      [answer(500, null), { kind: "failed" }],
      [new Response("<html>", { status: 200 }), { kind: "failed" }],
    ];
    for (const [response, expected] of cases) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(startDemo("owner")).resolves.toEqual(expected);
    }
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(startDemo("owner")).resolves.toEqual({ kind: "offline" });
  });

  it("signs out first, then starts the demo with the same role", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(answer(204, null)).mockResolvedValueOnce(answer(200, { url: "/t/demo", expires_at: "x" }));
    vi.stubGlobal("fetch", fetch);
    await expect(signOutAndStartDemo("owner")).resolves.toEqual({ kind: "opened", url: "/t/demo" });
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(["/auth/sign-out", "/auth/demo"]);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ role: "owner" });
  });
});
