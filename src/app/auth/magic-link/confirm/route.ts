import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { mockPortalAuth } from "@/mocks/portal-auth";

// `POST /auth/magic-link/confirm` on the host of a company: signs a customer in with the link or the code (PILOT-B7).
// The server's handler comes with #662; until then only the mock answers.
export async function POST(request: Request) {
  if (mockEnabled()) return mockPortalAuth("confirm", request);
  return new NextResponse(null, { status: 404 });
}
