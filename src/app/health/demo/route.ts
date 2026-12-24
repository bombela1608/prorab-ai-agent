import { mockEnabled } from "@/mocks/api";
import { demoCopyState } from "@/modules/identity/demo";
import { withRequestId } from "@/platform/request";

/**
 * GET /health/demo: 200 with `ready` when a visitor can enter the demo (a complete copy at `demo` with a demo login per
 * role), 200 with `off` while the demo is switched off, otherwise 503 with `missing`. The checks after a release call
 * it (scripts/release-check.ts). It signs no one in and changes nothing. The mock has a demo while it is on.
 * Cost: see demoCopyState.
 */
export const GET = withRequestId(async () => {
  if (mockEnabled()) return Response.json({ status: "ready" });
  const status = await demoCopyState();
  return Response.json({ status }, { status: status === "missing" ? 503 : 200 });
});
