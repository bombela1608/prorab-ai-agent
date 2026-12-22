import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { mockPortalAuth } from "@/mocks/portal-auth";

// `POST /auth/magic-link` on the host of a company: a link and a code for a customer (PILOT-B7). The server's handler
// comes with #662; until then only the mock answers, so the portal pages of PILOT-F6 can be built against it.
export async function POST(request: Request) {
  if (mockEnabled()) return mockPortalAuth("request", request);
  return new NextResponse(null, { status: 404 });
}
