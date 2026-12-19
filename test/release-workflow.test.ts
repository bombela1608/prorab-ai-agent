import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGION } from "../infra/names";

// A workflow cannot import infra/names.ts, so this test keeps its copy of the region the same (#184).
const workflow = readFileSync(".github/workflows/release.yml", "utf8");

describe("release workflow", () => {
  it("signs in to AWS in the region of the stacks", () => {
    expect(workflow.match(/aws-region: (\S+)/)?.[1]).toBe(REGION);
  });
});
