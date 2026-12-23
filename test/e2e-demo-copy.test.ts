import { describe, expect, it } from "vitest";
import { demoBuiltSince, demoCopyProblem } from "../e2e/demo-copy";

const ROLES = ["owner", "specialist"] as const;
const SINCE = new Date("2026-12-23T06:00:00Z");

describe("the demo copy that E2E_DEMO_BUILT promises", () => {
  it("is ready when the demo company took the address after the build started and has a login for each role", () => {
    expect(demoCopyProblem({ isDemo: true, updatedAt: new Date("2026-12-23T06:02:00Z") }, ["owner", "specialist"], ROLES, SINCE)).toBeNull();
  });

  it("fails when no company has the address demo", () => {
    expect(demoCopyProblem(null, [], ROLES, SINCE)).toBe("no company has the address demo");
  });

  it("fails when the company at demo is not a demo company", () => {
    expect(demoCopyProblem({ isDemo: false, updatedAt: new Date("2026-12-23T06:02:00Z") }, ["owner", "specialist"], ROLES, SINCE)).toMatch(/not a demo company/);
  });

  it("fails on a stale copy, one that took the address before the build of this run", () => {
    expect(demoCopyProblem({ isDemo: true, updatedAt: new Date("2026-12-22T03:00:00Z") }, ["owner", "specialist"], ROLES, SINCE)).toBe(
      "the copy at the address demo is stale: it took the address at 2026-12-22T03:00:00.000Z, before 2026-12-23T06:00:00.000Z",
    );
  });

  it("fails when a role has no active demo login", () => {
    expect(demoCopyProblem({ isDemo: true, updatedAt: new Date("2026-12-23T06:02:00Z") }, ["owner"], ROLES, SINCE)).toBe(
      "the copy at the address demo has no active demo login for: specialist",
    );
  });

  it("refuses an E2E_DEMO_BUILT that is not a time, such as the old 1", () => {
    expect(demoBuiltSince("2026-12-23T06:00:00Z")).toEqual(SINCE);
    for (const value of ["1", "", "yes", "2026-13-45T99:00:00Z"]) expect(() => demoBuiltSince(value)).toThrow("E2E_DEMO_BUILT must be");
  });
});
