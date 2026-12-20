// Compares the GraphQL schemas in code with the files in docs/api/graphql and fails on a difference.
import { readFileSync } from "node:fs";
import { buildASTSchema, Kind, lexicographicSortSchema, parse, type GraphQLSchema } from "graphql";
import { printSchemaWithDirectives } from "@graphql-tools/utils";
import { accountSchema } from "@/platform/graphql/account/schema";
import { portalSchema } from "@/platform/graphql/portal/schema";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { notBuiltFields } from "@/platform/graphql/resolvers";
import { SURFACES } from "./check-operations";
import { ACCOUNT_SCHEMA_FILES, PORTAL_SCHEMA_FILES, STAFF_SCHEMA_FILES } from "./schema-files";

const surfaces: { name: string; files: string[]; code: GraphQLSchema }[] = [
  { name: "staff", files: STAFF_SCHEMA_FILES, code: staffSchema },
  { name: "account", files: ACCOUNT_SCHEMA_FILES, code: accountSchema },
  { name: "portal", files: PORTAL_SCHEMA_FILES, code: portalSchema },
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

// MVP-I4, done when 4: no page needs MOCK_API, so no operation of a page may use a root field that is not built.
let notBuiltCount = 0;
for (const surface of SURFACES) {
  const code = surfaces.find((candidate) => candidate.name === surface.name)!.code;
  const notBuilt = notBuiltFields(code);
  notBuiltCount += notBuilt.size;
  for (const file of surface.operations) {
    for (const definition of parse(readFileSync(file, "utf8")).definitions) {
      if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
      for (const selection of definition.selectionSet.selections) {
        if (selection.kind === Kind.FIELD && notBuilt.has(selection.name.value)) {
          failed = true;
          console.error(`${file}: ${selection.name.value} is not built, so this page works only with MOCK_API=1.`);
        }
      }
    }
  }
}
if (!failed) console.log(`Pages: none uses an operation that is not built (${notBuiltCount} are not built).`);
if (failed) process.exit(1);
