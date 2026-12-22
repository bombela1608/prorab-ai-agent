import { describe, expect, it } from "vitest";
import { namesOf, needsEndToEnd, readsPath } from "../scripts/ci-changes";

// CI skips the end-to-end tests of a pull request that changes only documents that no code reads.

const ROLES = `const cache = parsePermissionTable(readFileSync(join(process.cwd(), "docs/api/permissions.md"), "utf8"));`;
const COMMENT = "// The steps are in docs/operations.md and `docs/roadmap.md`.";

describe("which changes need the end-to-end tests", () => {
  it("skips them when only documents change that no code reads, also when a comment names them", () => {
    expect(needsEndToEnd(["docs/operations.md", "docs/roadmap.md", "README.md", "docs/wireframes/portal.svg"], [ROLES, COMMENT])).toEqual({
      run: false,
      reason: "only documents changed (4 files), and no code reads them",
    });
  });

  it("runs them when code reads a changed document, or a folder that holds it", () => {
    expect(needsEndToEnd(["docs/api/permissions.md"], [ROLES]).run).toBe(true);
    expect(needsEndToEnd(["docs/api/README.md"], [`readdirSync("docs/api/graphql")`, `"docs/api"`]).run).toBe(true);
  });

  it("runs them when any file is not a document", () => {
    expect(needsEndToEnd(["docs/operations.md", "src/app/page.tsx"], [])).toEqual({ run: true, reason: "src/app/page.tsx is not a document" });
    expect(needsEndToEnd(["docs/api/graphql/staff.graphql"], []).run).toBe(true);
    expect(needsEndToEnd([".github/workflows/ci.yml"], []).run).toBe(true);
  });

  it("runs them when the list of changes is empty, as the diff was not read", () => {
    expect(needsEndToEnd(["", " "], []).run).toBe(true);
  });
});

describe("namesOf and readsPath", () => {
  it("give the folders and the file under the top folder, which a source could read", () => {
    expect(namesOf("docs/api/permissions.md")).toEqual(["docs/api", "docs/api/permissions.md"]);
    expect(namesOf("README.md")).toEqual([]);
  });

  it("count a path in quotes, not in a comment and not a longer name", () => {
    expect(readsPath(ROLES, "docs/api/permissions.md")).toBe(true);
    expect(readsPath(ROLES, "docs/api")).toBe(true);
    expect(readsPath(COMMENT, "docs/operations.md")).toBe(false);
    expect(readsPath(`"docs/api-old/x.md"`, "docs/api")).toBe(false);
  });
});

describe("the sources of this repository", () => {
  it("make a change of the state machines run the end-to-end tests, and a change of the roadmap not", async () => {
    const { execFileSync } = await import("node:child_process");
    const decide = (file: string) => execFileSync("node", ["scripts/ci-changes.ts"], { input: `${file}\n`, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
    expect(decide("docs/state-machines.md")).toMatch(/^End-to-end tests run: code reads docs\/state-machines.md/);
    expect(decide("docs/roadmap.md")).toMatch(/^End-to-end tests are skipped/);
    // Only a unit test reads it, and the unit tests run anyway.
    expect(decide("docs/milestones/pilot/backend.md")).toMatch(/^End-to-end tests are skipped/);
  });
});
