import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGION } from "../infra/names";

// A workflow cannot import infra/names.ts, so this test keeps its copy of the region the same (#184). It also keeps the
// release gate (#462): no commit is released unless the main flows pass on its production build.
const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };

/** The text of one job of the workflow: from its name, two spaces in, to the next job. */
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const next = workflow.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
}

describe("release workflow", () => {
  it("signs in to AWS in the region of the stacks", () => {
    expect(workflow.match(/aws-region: (\S+)/)?.[1]).toBe(REGION);
  });

  it("runs only the tests of the release gate in the integration project, on a production build", () => {
    expect(packageJson.scripts["e2e:gate"]).toBe("RELEASE_GATE=1 playwright test --project=integration --grep @release-gate");
  });

  it("runs the gate on the commit of the release, after its CI, and not when going back", () => {
    const gate = job("gate");
    expect(gate).toContain("needs: wait-ci");
    expect(gate).toContain("if: ${{ !inputs.back }}");
    expect(gate).toContain("ref: ${{ github.sha }}");
    expect(gate).toContain("run: npm run build");
    expect(gate).toContain("run: npm run e2e:gate");
    // The gate gets no secret and no role of AWS: it only reads the code.
    expect(gate).not.toContain("secrets.");
    expect(gate).not.toContain("configure-aws-credentials");
  });

  it("releases only after a passed gate, and goes back without it", () => {
    const release = job("release");
    expect(release).toContain("needs: [wait-ci, gate]");
    expect(release).toContain("if: ${{ !cancelled() && (inputs.back || (needs.wait-ci.result == 'success' && needs.gate.result == 'success')) }}");
  });
});
