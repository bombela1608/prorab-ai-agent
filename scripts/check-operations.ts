// Checks the operations of our pages against the schema files in docs/api/graphql. A field that was renamed or removed
// in the schema, but is still used by a page, fails with both places: the line of the operation and the type in the schema.
import { globSync, readFileSync } from "node:fs";
import { buildASTSchema, parse, Source, validate, type GraphQLError } from "graphql";
import { ACCOUNT_SCHEMA_FILES, PORTAL_SCHEMA_FILES, STAFF_SCHEMA_FILES } from "./schema-files";

/** The schema files (scripts/schema-files.ts) and the operation files of each surface, as in codegen.ts. */
export const SURFACES = [
  {
    name: "staff",
    schema: STAFF_SCHEMA_FILES,
    operations: globSync("src/app/t/**/*.graphql").filter((file) => !file.endsWith(".account.graphql")),
  },
  {
    name: "account",
    schema: ACCOUNT_SCHEMA_FILES,
    operations: [...globSync("src/app/account/**/*.graphql"), ...globSync("src/app/t/**/*.account.graphql")],
  },
  {
    name: "portal",
    schema: PORTAL_SCHEMA_FILES,
    operations: globSync("src/app/portal/**/*.graphql"),
  },
];

/** The line in the schema files where a type is defined, such as docs/api/graphql/staff/01-mvp.graphql:131. */
export function definitionOf(typeName: string, schemaFiles: string[]): string | null {
  const pattern = new RegExp(`^(type|input|enum|interface|union|scalar) ${typeName}\\b`);
  for (const file of schemaFiles) {
    const lines = readFileSync(file, "utf8").split("\n");
    const index = lines.findIndex((line) => pattern.test(line));
    if (index >= 0) return `${file}:${index + 1}`;
  }
  return null;
}

/** The type that an error is about, from the message of graphql-js, such as `Cannot query field "x" on type "Employee"`. */
export function typeOfError(message: string): string | null {
  return /on type "(\w+)"/.exec(message)?.[1] ?? /field "(\w+)\.\w+"/.exec(message)?.[1] ?? /type "(\w+)"/.exec(message)?.[1] ?? null;
}

export function describeError(error: GraphQLError, file: string, schemaFiles: string[]): string {
  const where = error.locations?.[0];
  const place = where ? `${file}:${where.line}:${where.column}` : file;
  const typeName = typeOfError(error.message);
  const schemaPlace = typeName ? definitionOf(typeName, schemaFiles) : null;
  return `${place}: ${error.message}${schemaPlace ? `\n  ${typeName} is defined at ${schemaPlace}` : ""}`;
}

function main() {
  let problems = 0;
  for (const surface of SURFACES) {
    const schema = buildASTSchema(parse(surface.schema.map((file) => readFileSync(file, "utf8")).join("\n")));
    for (const file of surface.operations) {
      const document = parse(new Source(readFileSync(file, "utf8"), file));
      for (const error of validate(schema, document)) {
        problems++;
        console.error(describeError(error, file, surface.schema));
      }
    }
    console.log(`Operations ${surface.name}: ${surface.operations.length} files checked.`);
  }
  if (problems > 0) {
    console.error(`${problems} operation(s) do not fit the schema.`);
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith("check-operations.ts")) main();
