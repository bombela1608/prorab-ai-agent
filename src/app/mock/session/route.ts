import { NextResponse } from "next/server";
import { isRoleName, MOCK_ROLE_COOKIE, mockEnabled } from "@/mocks/api";
import { safeReturnTo } from "@/platform/pages/return-to";

/** Starts the mock session with the chosen role and leads back to the page that asked for sign-in. */
export async function POST(request: Request) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const form = await request.formData();
  const role = String(form.get("role") ?? "");
  if (!isRoleName(role)) return new NextResponse("Unknown role", { status: 400 });
  const back = safeReturnTo(String(form.get("next") ?? "")) ?? "/t/alpha";
  const response = NextResponse.redirect(new URL(back, request.url), 303);
  response.cookies.set(MOCK_ROLE_COOKIE, role, { httpOnly: true, sameSite: "lax", path: "/" });
  return response;
}
