import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOUR_MS } from "@/platform/time/units";
import { authState, DEMO_SESSION_HOURS, loginByEmail, MOCK_PASSWORD, mockForgotPassword, mockSignIn, mockStartDemo, resetMockAuth, sessionById, startSession } from "./auth";
import { DEMO_LOGINS, DEMO_TENANT, MOCK_ACCOUNT } from "./fixtures";

const DEVICE = "Chrome, Mac";

beforeEach(() => resetMockAuth());
afterEach(() => vi.useRealTimers());

function sessionOf(answer: ReturnType<typeof mockStartDemo>) {
  if (!("session" in answer) || !answer.session) throw new Error(`No session started: ${JSON.stringify(answer)}`);
  return answer.session.id;
}

describe("the demo session of the mock", () => {
  it("signs the owner in as Anna Lopez and opens the dashboard of the demo company", () => {
    const answer = mockStartDemo({ role: "owner" }, { device: DEVICE, sessionId: null });
    expect(answer).toMatchObject({ status: 200, body: { url: "/t/demo" } });
    expect(sessionById(sessionOf(answer))?.loginId).toBe(DEMO_LOGINS.owner.id);
  });

  it("signs the specialist in as Dina Roy and opens My visits", () => {
    const answer = mockStartDemo({ role: "specialist" }, { device: DEVICE, sessionId: null });
    expect(answer).toMatchObject({ status: 200, body: { url: "/t/demo/work" } });
    expect(sessionById(sessionOf(answer))?.loginId).toBe(DEMO_LOGINS.specialist.id);
  });

  it("refuses an unknown role", () => {
    expect(mockStartDemo({ role: "admin" }, { device: DEVICE, sessionId: null })).toMatchObject({ status: 400, code: "VALIDATION" });
  });

  it("ends the session 4 hours after its start, however much it is used", () => {
    vi.useFakeTimers({ now: new Date("2026-12-21T10:00:00Z") });
    const answer = mockStartDemo({ role: "owner" }, { device: DEVICE, sessionId: null });
    expect(answer).toMatchObject({ body: { expires_at: "2026-12-21T14:00:00.000Z" } });
    const id = sessionOf(answer);
    vi.advanceTimersByTime(DEMO_SESSION_HOURS * HOUR_MS - 1);
    expect(sessionById(id)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(sessionById(id)).toBeNull();
  });

  it("never replaces the session of a real login without a question", () => {
    const real = startSession(MOCK_ACCOUNT.id, DEVICE);
    expect(mockStartDemo({ role: "owner" }, { device: DEVICE, sessionId: real.id })).toMatchObject({ status: 409, code: "CONFLICT", reason: "signed_in" });
    expect(sessionById(real.id)).not.toBeNull();
  });

  it("replaces a demo session, so the visitor can change the role", () => {
    const first = sessionOf(mockStartDemo({ role: "owner" }, { device: DEVICE, sessionId: null }));
    const second = sessionOf(mockStartDemo({ role: "specialist" }, { device: DEVICE, sessionId: first }));
    expect(sessionById(first)).toBeNull();
    expect(sessionById(second)?.loginId).toBe(DEMO_LOGINS.specialist.id);
  });

  it("gives the demo logins only the demo company, and the example login not the demo company", () => {
    for (const login of Object.values(DEMO_LOGINS)) expect(authState().logins.get(login.id)?.memberships).toEqual([{ tenantId: DEMO_TENANT.id, role: login.role }]);
    expect(authState().logins.get(MOCK_ACCOUNT.id)?.memberships.map((entry) => entry.tenantId)).not.toContain(DEMO_TENANT.id);
    expect(DEMO_TENANT).toMatchObject({ slug: "demo", legalName: "Bright Home Services", isDemo: true });
  });

  it("lets nobody sign in to a demo login with a password, and sends it no email", () => {
    const email = DEMO_LOGINS.owner.email;
    expect(mockSignIn({ email, password: "" }, DEVICE)).toMatchObject({ status: 400, reason: "wrong_sign_in" });
    expect(mockSignIn({ email, password: MOCK_PASSWORD }, DEVICE)).toMatchObject({ status: 400 });
    mockForgotPassword({ email });
    expect(authState().mailbox).toEqual([]);
    expect(loginByEmail(email)?.isDemo).toBe(true);
  });
});
