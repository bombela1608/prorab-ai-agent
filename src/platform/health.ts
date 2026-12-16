import type { Database } from "@/platform/db";
import { log } from "@/platform/log";

// The load balancer waits a few seconds; a database that answers slower counts as unreachable.
const DATABASE_TIMEOUT_MS = 2_000;

/** Returns true if the database answers within DATABASE_TIMEOUT_MS. Cost: one `select 1`. */
export async function databaseReachable(database: Database): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The database did not answer in time.")), DATABASE_TIMEOUT_MS);
    });
    await Promise.race([database.$queryRaw`select 1`, timeout]);
    return true;
  } catch (error) {
    log.warn("Health check cannot reach the database", { error: String(error) });
    return false;
  } finally {
    clearTimeout(timer);
  }
}
