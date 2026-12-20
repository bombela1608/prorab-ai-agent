import { describe, expect, it } from "vitest";
import { withRequestId } from "./index";

// #142: a handler that threw answered without the reference that every answer carries.
describe("a route handler that throws", () => {
  it("answers 500 without details, with the request id", async () => {
    const failing = withRequestId(async () => {
      throw new Error("database is down");
    });
    const response = await failing(new Request("http://localhost/auth/sign-in", { method: "POST" }));
    expect(response.status).toBe(500);
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
    expect(await response.json()).toEqual({ type: "about:blank", title: "Something went wrong.", status: 500, code: "INTERNAL" });
  });
});
