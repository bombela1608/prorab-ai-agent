// Writes the stored operations of our pages: every operation of src/generated/graphql with the SHA-256 of its text.
// In production the GraphQL endpoints accept only these. Runs after each code generation (codegen.ts).
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { formatDocument, stringifyDocument } from "@urql/core";
import { Kind, type DocumentNode } from "graphql";

/** The file the endpoints read. Not stored in Git, like the rest of src/generated/graphql. */
const OUTPUT = "src/generated/graphql/operations.json";

/**
 * The text of an operation as urql sends it: urql adds __typename to every selection of queries and mutations before
 * it hashes the text, and sends subscriptions as they are. The server and the browser must hash the same text, so both
 * use these functions of urql.
 */
export function operationText(document: DocumentNode): string {
  const subscription = document.definitions.some((definition) => definition.kind === Kind.OPERATION_DEFINITION && definition.operation === "subscription");
  return stringifyDocument(subscription ? document : formatDocument(document));
}

export function operationHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function main() {
  const manifest: Record<string, Record<string, string>> = {};
  for (const surface of ["staff", "account", "portal"] as const) {
    const generated = (await import(`../src/generated/graphql/${surface}`)) as Record<string, unknown>;
    manifest[surface] = {};
    for (const [name, value] of Object.entries(generated)) {
      if (!name.endsWith("Document")) continue;
      const text = operationText(value as DocumentNode);
      manifest[surface][operationHash(text)] = text;
    }
  }
  writeFileSync(OUTPUT, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Stored operations: ${Object.values(manifest).reduce((sum, list) => sum + Object.keys(list).length, 0)} in ${OUTPUT}.`);
}

if (process.argv[1]?.endsWith("operations.ts")) void main();
