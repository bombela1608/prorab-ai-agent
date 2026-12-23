import { config } from "@/platform/config";
import { db } from "@/platform/db";
import { databaseReachable } from "@/platform/health";
import { withRequestId } from "@/platform/request";

/**
 * 200 if the application reaches the database, otherwise 503. The load balancer calls it, and a release reads the
 * version to see that the new one answers (scripts/release-check.ts). The version is the Git commit, as in error reports.
 */
export const GET = withRequestId(async () => {
  const ok = await databaseReachable(db());
  return Response.json({ status: ok ? "ok" : "unavailable", version: config().APP_VERSION }, { status: ok ? 200 : 503 });
});
