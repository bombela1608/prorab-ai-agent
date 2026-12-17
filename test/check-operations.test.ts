import { readFileSync } from "node:fs";
import { buildASTSchema, parse, Source, validate } from "graphql";
import { expect, it } from "vitest";
import { describeError } from "../scripts/check-operations";

// MVP-I1, done when 1: a renamed field that a page uses fails `npm run check` and names both places.

const SCHEMA_FILES = ["docs/api/graphql/staff/00-common.graphql", "docs/api/graphql/staff/01-mvp.graphql"];

it("names the operation and the type in the schema when a used field is renamed", () => {
  const text = SCHEMA_FILES.map((file) => readFileSync(file, "utf8")).join("\n").replace("  fullName: String!\n  position: String", "  displayName: String!\n  position: String");
  const schema = buildASTSchema(parse(text));
  const file = "src/app/t/[slug]/team/employees/employees.graphql";
  const errors = validate(schema, parse(new Source(readFileSync(file, "utf8"), file)));
  expect(errors.length).toBeGreaterThan(0);
  const message = describeError(errors[0], file, SCHEMA_FILES);
  expect(message).toMatch(/^src\/app\/t\/\[slug\]\/team\/employees\/employees\.graphql:\d+:\d+: Cannot query field "fullName" on type "Employee"\./);
  expect(message).toMatch(/Employee is defined at docs\/api\/graphql\/staff\/01-mvp\.graphql:\d+$/);
});
