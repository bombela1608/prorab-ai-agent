// Whether the demo copy that E2E_DEMO_BUILT promises is there and new (e2e/demo.ts). Apart from the database, so the
// rule has unit tests (test/e2e-demo-copy.test.ts); e2e/setup/check-demo-copy.ts reads the rows.

/** The company at the address `demo`, as the database has it, or null. */
export type DemoCopyRow = { isDemo: boolean; updatedAt: Date } | null;

/**
 * What is wrong with the copy, or null when it is ready: the company at `demo` is a demo company, it took that address
 * at or after `since` (the swap sets updatedAt, src/modules/demo/copies.ts), and each role has an active demo login.
 * An older copy is stale: built by another run or before this checkout.
 */
export function demoCopyProblem(row: DemoCopyRow, rolesWithLogin: readonly string[], roles: readonly string[], since: Date): string | null {
  if (!row) return "no company has the address demo";
  if (!row.isDemo) return "the company at the address demo is not a demo company";
  if (row.updatedAt.getTime() < since.getTime()) {
    return `the copy at the address demo is stale: it took the address at ${row.updatedAt.toISOString()}, before ${since.toISOString()}`;
  }
  const missing = roles.filter((role) => !rolesWithLogin.includes(role));
  if (missing.length) return `the copy at the address demo has no active demo login for: ${missing.join(", ")}`;
  return null;
}

/** E2E_DEMO_BUILT: the time the step demo:build started, as an ISO time. Anything else is a mistake in ci.yml. */
export function demoBuiltSince(value: string): Date {
  const since = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(since.getTime())) {
    throw new Error(`E2E_DEMO_BUILT must be the time the step demo:build started, like 2026-12-23T06:00:00Z, not "${value}"`);
  }
  return since;
}
