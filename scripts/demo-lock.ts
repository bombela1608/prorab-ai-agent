// One build of the demo company at a time (PILOT-B11). A release builds a copy after its update (scripts/release.ts),
// the rule DemoPurge builds one every night at 12:00 UTC (infra/stack.ts), and a person may run `npm run demo:build`.
// Two builds at once would each retire the unfinished copy of the other. The lock is a session lock of PostgreSQL on a
// connection of its own: it ends with the process, also when the task is stopped, so a dead build never blocks the next.
import pg from "pg";

/** The name of the lock, hashed to the number that PostgreSQL locks. */
export const DEMO_BUILD_LOCK = "demo:build";

/**
 * Takes the lock of the demo build without waiting. Returns the function that gives it back, or null when another
 * build holds it. Cost: one connection, held for the whole build.
 */
export async function takeDemoBuildLock(databaseUrl: string): Promise<(() => Promise<void>) | null> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ taken: boolean }>("select pg_try_advisory_lock(hashtextextended($1, 0)) as taken", [DEMO_BUILD_LOCK]);
    if (rows[0]?.taken) return () => client.end();
  } catch (error) {
    await client.end();
    throw error;
  }
  await client.end();
  return null;
}
