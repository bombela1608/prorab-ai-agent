import { NextResponse } from "next/server";
import { demoEnabled } from "@/app/demo/enabled";
import { mockStartDemo } from "@/mocks/auth";
import { startDemo } from "@/modules/identity/demo";
import { PROBLEM_TYPE, authRoute } from "@/platform/auth/routes";
import { t } from "@/ui/messages";

const NOT_FOUND = 404;

/** Starts a demo session. A demo session in the browser may call it, to look as the other role. */
const start = authRoute(mockStartDemo, startDemo, { demo: true });

/** POST /auth/demo: signs the visitor in to the demo company as the owner or the specialist. 404 while the demo is off. */
export async function POST(request: Request): Promise<Response> {
  if (!demoEnabled(request.headers)) {
    const body = { type: "about:blank", title: t("demo.start.api.off"), status: NOT_FOUND, code: "NOT_FOUND" };
    return new NextResponse(JSON.stringify(body), { status: NOT_FOUND, headers: { "content-type": PROBLEM_TYPE } });
  }
  return start(request);
}
