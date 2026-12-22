import { appendFileSync } from "node:fs";
import { relative } from "node:path";
import { expect, inject } from "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    /** A file where the test helpers note which test file made each company (#622). */
    companyLog: string;
  }
}

/**
 * Notes the test file that made a company, so the check of history after the run (test/created-history.ts) can name
 * the file of a record that has no `created` row. Called by the helpers that make companies for tests.
 */
export function noteCompany(id: string) {
  const file = expect.getState().testPath;
  if (!file) return;
  appendFileSync(inject("companyLog"), `${JSON.stringify({ id, file: relative(process.cwd(), file) })}\n`);
}
