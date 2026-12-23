import { appendFileSync } from "node:fs";
import { relative } from "node:path";
import type {} from "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    /** A file where the test helpers note which test file made each company (#622). */
    companyLog: string;
  }
}

/**
 * Notes the test file that made a company, so the check of history after the run (test/created-history.ts) can name
 * the file of a record that has no `created` row. Called by the helpers that make companies for tests; does nothing
 * outside a Vitest run.
 */
export async function noteCompany(id: string): Promise<void> {
  // The e2e setup scripts use the same helpers outside Vitest, where vitest cannot even be loaded.
  if (!process.env.VITEST) return;
  const { expect, inject } = await import("vitest");
  const file = expect.getState().testPath;
  if (!file) return;
  appendFileSync(inject("companyLog"), `${JSON.stringify({ id, file: relative(process.cwd(), file) })}\n`);
}
