import type { CodegenConfig } from "@graphql-codegen/cli";
import { ACCOUNT_SCHEMA_FILES, PORTAL_SCHEMA_FILES, STAFF_SCHEMA_FILES } from "./scripts/schema-files";

// Types and documents of our operations, from the schema files in docs/api/graphql. The output is not stored in Git.
// Staff operations live next to their page in src/app/t, account operations in src/app/account, and the operations of
// the portal pages of a company host in src/app/portal (PILOT-F4).

const scalars = {
  DateTime: "string",
  Date: "string",
  Decimal: "string",
  BigInt: "string",
  JSON: "unknown",
  URL: "string",
};

const plugins = ["typescript-operations", "typed-document-node"];
const config = {
  scalars,
  enumsAsTypes: true,
  avoidOptionals: { field: true, inputValue: false, object: true, defaultValue: false },
  useTypeImports: true,
  skipTypename: true,
  dedupeFragments: true,
};

const codegen: CodegenConfig = {
  overwrite: true,
  silent: true,
  // The list of stored operations, which production accepts, follows every generation, also in watch mode.
  hooks: { afterAllFileWrite: ["tsx scripts/operations.ts"] },
  generates: {
    "src/generated/graphql/staff.ts": {
      schema: STAFF_SCHEMA_FILES,
      documents: ["src/app/t/**/*.graphql", "!src/app/t/**/*.account.graphql"],
      plugins,
      config,
    },
    "src/generated/graphql/account.ts": {
      schema: ACCOUNT_SCHEMA_FILES,
      documents: ["src/app/account/**/*.graphql", "src/app/t/**/*.account.graphql"],
      plugins,
      config,
    },
    "src/generated/graphql/portal.ts": {
      schema: PORTAL_SCHEMA_FILES,
      documents: ["src/app/portal/**/*.graphql"],
      plugins,
      config,
    },
  },
};

export default codegen;
