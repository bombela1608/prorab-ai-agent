import { parse, validate } from "graphql";
import { describe, expect, it } from "vitest";
import { accountSchema } from "./account/schema";
import { staffSchema } from "./staff/schema";

// Issue #270: a stored operation with @include or @skip got VALIDATION from the real server, while
// scripts/check-operations.ts, which builds the schema from SDL, accepted it.
describe("the directives of the schemas", () => {
  for (const [name, schema] of [
    ["staff", staffSchema],
    ["account", accountSchema],
  ] as const) {
    it(`${name} accepts @include and @skip in an operation`, () => {
      const document = parse("query Probe($with: Boolean!, $without: Boolean!) { __typename @include(if: $with) __schema @skip(if: $without) { description } }");
      expect(validate(schema, document)).toEqual([]);
    });

    it(`${name} keeps its own directives`, () => {
      const names = schema.getDirectives().map((directive) => directive.name);
      expect(names).toEqual(expect.arrayContaining(["include", "skip", "deprecated", "auth", "transition", "confirm"]));
    });
  }
});
