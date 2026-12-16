// Compares the GraphQL schemas in code with the files in docs/api/graphql and fails on a difference.
import { readFileSync } from "node:fs";
import { buildASTSchema, lexicographicSortSchema, parse, type GraphQLSchema } from "graphql";
import { printSchemaWithDirectives } from "@graphql-tools/utils";
import { accountSchema } from "@/platform/graphql/account/schema";
import { staffSchema } from "@/platform/graphql/staff/schema";

const DOCS = "docs/api/graphql";

const surfaces: { name: string; files: string[]; code: GraphQLSchema }[] = [
  { name: "staff", files: [`${DOCS}/staff/00-common.graphql`, `${DOCS}/staff/01-mvp.graphql`], code: staffSchema },
  { name: "account", files: [`${DOCS}/account.graphql`], code: accountSchema },
];

const print = (schema: GraphQLSchema) => printSchemaWithDirectives(lexicographicSortSchema(schema)).trim().split("\n");

let failed = false;
for (const surface of surfaces) {
  const documented = buildASTSchema(parse(surface.files.map((f) => readFileSync(f, "utf8")).join("\n")));
  const expected = print(documented);
  const actual = print(surface.code);
  const missing = expected.filter((line) => !actual.includes(line));
  const extra = actual.filter((line) => !expected.includes(line));
  if (missing.length || extra.length || expected.join("\n") !== actual.join("\n")) {
    failed = true;
    console.error(`The ${surface.name} schema in code differs from ${surface.files.join(", ")}.`);
    for (const line of missing) console.error(`  only in docs: ${line.trim()}`);
    for (const line of extra) console.error(`  only in code: ${line.trim()}`);
    if (!missing.length && !extra.length) console.error("  The same lines in another order.");
  } else {
    console.log(`GraphQL ${surface.name}: code and docs agree.`);
  }
}
if (failed) process.exit(1);
