import pg from "pg";
import { vi } from "vitest";

// Counts what the code sends to the database while `run` runs: every statement through pg, the client of the Prisma
// adapter, and the transactions among them. For tests of the cost of a read, such as one page load.

export interface QueryCount {
  queries: number;
  transactions: number;
  statements: string[];
}

const TRANSACTION_START = /^\s*BEGIN\b/i;

export async function countQueries<T>(run: () => Promise<T>): Promise<{ result: T; count: QueryCount }> {
  const statements: string[] = [];
  const original = pg.Client.prototype.query;
  const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: pg.Client, ...args: unknown[]) {
    const [config] = args;
    const text = typeof config === "string" ? config : (config as { text?: string } | undefined)?.text;
    if (text) statements.push(text);
    return (original as (...rest: unknown[]) => unknown).apply(this, args) as never;
  });
  try {
    const result = await run();
    return { result, count: { queries: statements.length, transactions: statements.filter((text) => TRANSACTION_START.test(text)).length, statements } };
  } finally {
    spy.mockRestore();
  }
}
