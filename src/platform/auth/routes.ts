import { NextResponse } from "next/server";
import { cookieOf, mockEnabled } from "@/mocks/api";
import { deviceOf, MOCK_SESSION_COOKIE, type AuthAnswer } from "@/mocks/auth";

// Route handlers of the REST sign-in API under /auth, as in docs/api/openapi.yaml.
// With MOCK_API=1 they answer from src/mocks/auth.ts. The server answers come with MVP-B3; until then they are 501.

/** Media type of an error answer. See "REST conventions" in docs/api/README.md. */
export const PROBLEM_TYPE = "application/problem+json";

type MockHandler = (body: Record<string, unknown>, context: { device: string; sessionId: string | null }) => AuthAnswer;

function problem(answer: Extract<AuthAnswer, { code: string }>): NextResponse {
  const { status, code, reason, title, errors, retryAfter } = answer;
  return new NextResponse(JSON.stringify({ type: "about:blank", title, status, code, ...(reason ? { reason } : {}), ...(errors ? { errors } : {}) }), {
    status,
    headers: { "content-type": PROBLEM_TYPE, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) },
  });
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A POST handler of /auth: the mock answer, or 501 until MVP-B3. */
export function authRoute(mock: MockHandler, options: { body?: boolean } = {}) {
  return async (request: Request): Promise<NextResponse> => {
    if (!mockEnabled()) return problem({ status: 501, code: "NOT_IMPLEMENTED", title: "Sign-in on the server comes with MVP-B3." });
    const body = options.body === false ? {} : await bodyOf(request);
    if (!body) return problem({ status: 400, code: "VALIDATION", title: "The body must be a JSON object." });
    const answer = mock(body, { device: deviceOf(request.headers.get("user-agent")), sessionId: cookieOf(request, MOCK_SESSION_COOKIE) });
    if ("code" in answer) return problem(answer);
    const response = answer.status === 204 ? new NextResponse(null, { status: 204 }) : NextResponse.json(answer.body, { status: answer.status });
    if ("session" in answer && answer.session) {
      response.cookies.set(MOCK_SESSION_COOKIE, answer.session.id, { httpOnly: true, sameSite: "lax", path: "/" });
    }
    return response;
  };
}
