import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The workflows and infra/ decide what reaches production and who may take the release role in AWS, so their owner
// reviews each change of them (review of #673).

const rules = readFileSync(".github/CODEOWNERS", "utf8")
  .split("\n")
  .filter((line) => line.trim() && !line.startsWith("#"))
  .map((line) => line.trim().split(/\s+/));

describe("CODEOWNERS", () => {
  it("names an owner for the workflows, infra/ and this file itself", () => {
    const owners = Object.fromEntries(rules.map(([path, ...names]) => [path, names]));
    for (const path of ["/.github/workflows/", "/infra/", "/.github/CODEOWNERS"]) expect(owners[path]).toEqual(["@bombela1608"]);
  });

  it("has no rule after them that takes the paths away again", () => {
    // In CODEOWNERS the last matching rule wins; a catch-all after them would replace their owner.
    expect(rules.map(([path]) => path).filter((path) => path === "*" || path === "/")).toEqual([]);
  });
});
