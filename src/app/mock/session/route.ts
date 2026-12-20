import { NextResponse } from "next/server";
import { alphaLocationIdsOf, isRoleName, mockEnabled } from "@/mocks/api";
import { deviceOf, MOCK_SESSION_COOKIE, startSession } from "@/mocks/auth";
import { MOCK_ACCOUNT } from "@/mocks/fixtures";
import { safeReturnTo } from "@/platform/pages/return-to";

/**
 * Signs in the example login with the chosen role in alpha and leads back to the page that asked for sign-in.
 * `locations`, names separated by commas, limits the member to those locations of alpha (#182); without it, every one.
 */
export async function POST(request: Request) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const form = await request.formData();
  const role = String(form.get("role") ?? "");
  if (!isRoleName(role)) return new NextResponse("Unknown role", { status: 400 });
  const names = String(form.get("locations") ?? "")
    .split(",")
    .filter((name) => name.trim() !== "");
  const locationIds = names.length > 0 ? alphaLocationIdsOf(names) : null;
  if (names.length > 0 && !locationIds) return new NextResponse("Unknown location", { status: 400 });
  const back = safeReturnTo(String(form.get("next") ?? "")) ?? "/t/alpha";
  const session = startSession(MOCK_ACCOUNT.id, deviceOf(request.headers.get("user-agent")), role, locationIds);
  const response = NextResponse.redirect(new URL(back, request.url), 303);
  response.cookies.set(MOCK_SESSION_COOKIE, session.id, { httpOnly: true, sameSite: "lax", path: "/" });
  return response;
}
