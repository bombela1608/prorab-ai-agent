import { db } from "@/platform/db";
import { databaseReachable } from "@/platform/health";
import { withRequestId } from "@/platform/request";

/** 200 if the application reaches the database, otherwise 503. The load balancer calls it. */
export const GET = withRequestId(async () => {
  const ok = await databaseReachable(db());
  return Response.json({ status: ok ? "ok" : "unavailable" }, { status: ok ? 200 : 503 });
});
