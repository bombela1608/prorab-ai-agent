import { DEMO_ROLES, DEMO_SLUG, demoFirstPage, isDemoRole } from "@/app/demo/paths";
import { config } from "@/platform/config";
import { log } from "@/platform/log";
import { countAttempt, ipSubject, secondsLeft } from "@/platform/rate-limit";
import { asSystem, withTenant } from "@/platform/tenancy";
import { HOUR_MS } from "@/platform/time/units";
import { t } from "@/ui/messages";
import { fieldProblem, invalid, tooManyAttempts, type AuthAnswer, type AuthRequest } from "./answers";
import { endSessions, sessionIn, startSession } from "./sessions";

// Demo sessions of PILOT-B11: a visitor signs in as a demo login of the demo company, without email or password.
// docs/milestones/pilot/backend.md#pilot-b11-public-demo.

/** A demo session lasts this long from its start. Use does not extend it. */
export const DEMO_SESSION_HOURS = 4;
/** Demo sessions that one IP may start within an hour. More would let one visitor copy the demo company quickly. */
export const DEMO_SESSIONS_PER_IP_HOUR = 20;

const DEMO_SESSION_MS = DEMO_SESSION_HOURS * HOUR_MS;
/** The cookie of a demo session ends with the session, so the browser does not keep it longer. */
export const DEMO_SESSION_MAX_AGE_SECONDS = DEMO_SESSION_MS / 1000;
/** The status of a membership that may sign in. */
const ACTIVE = "active";

const notFound = (): AuthAnswer => ({ status: 404, code: "NOT_FOUND", title: t("demo.start.api.off") });

/**
 * POST /auth/demo: signs the visitor in as the demo login of the role, with a session of DEMO_SESSION_HOURS, and answers
 * with the first page of the role. A session of a real login in the browser answers 409 `signed_in`; a demo session
 * there is ended and replaced. 404 while DEMO_ENABLED is false or before the demo company is built.
 * Cost: one system transaction for the cookie, the limit per IP and the company; one read-only company transaction for
 * the login; one system transaction for the session.
 */
export async function startDemo(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  if (!config().DEMO_ENABLED) return notFound();
  const role = body.role;
  if (!isDemoRole(role)) return invalid(t("demo.start.api.role"), [fieldProblem("role", "invalid")]);

  const found = await asSystem(async (tx) => {
    const current = request.sessionId ? await sessionIn(tx, request.sessionId, now) : null;
    if (current && !current.demo) return "signed_in" as const;
    // The address first: a visitor above the limit learns nothing more.
    if ((await countAttempt(tx, `demo-session:ip:${ipSubject(request.ip)}`, HOUR_MS, now)) > DEMO_SESSIONS_PER_IP_HOUR) return "limited" as const;
    if (current) await endSessions(tx, current.userId, now, { only: current.id });
    return tx.tenant.findFirst({ where: { slug: DEMO_SLUG, isDemo: true }, select: { id: true } });
  });
  if (found === "signed_in") return { status: 409, code: "CONFLICT", reason: "signed_in", title: t("demo.start.api.signedIn") };
  if (found === "limited") return tooManyAttempts(secondsLeft(now, HOUR_MS));
  if (!found) return notFound();

  // Read as app_demo: the login must be a demo login with an active membership of this role in the demo company.
  const membership = await withTenant(
    found.id,
    (tx) => tx.membership.findFirst({ where: { status: ACTIVE, role: { key: role }, user: { isDemo: true } }, select: { userId: true } }),
    { readOnly: true },
  );
  if (!membership?.userId) return notFound();
  const userId = membership.userId;

  // The IP of a visitor of the demo is not kept: the session row gets none, and the log line names only the role.
  const token = await asSystem((tx) => startSession(tx, userId, request.device, null, now, DEMO_SESSION_MS));
  log.info("Demo session started", { role });
  return {
    status: 200,
    body: { url: demoFirstPage(role), expires_at: new Date(now.getTime() + DEMO_SESSION_MS).toISOString() },
    session: { id: token, maxAgeSeconds: DEMO_SESSION_MAX_AGE_SECONDS },
  };
}

/** Whether a visitor can enter the demo now: `off` while DEMO_ENABLED is false, `missing` without a usable copy. */
export type DemoCopyState = "off" | "ready" | "missing";

/**
 * The state of the copy at `demo`, for GET /health/demo and the checks after a release: `ready` when a demo company has
 * the address and has an active demo login for each role of DEMO_ROLES, as /auth/demo needs. A copy gets the address
 * only when its build is complete (src/modules/demo/copies.ts). It signs no one in and changes nothing.
 * Cost: one read of the company by its unique address; one read-only company transaction for the memberships.
 */
export async function demoCopyState(): Promise<DemoCopyState> {
  if (!config().DEMO_ENABLED) return "off";
  const found = await asSystem((tx) => tx.tenant.findFirst({ where: { slug: DEMO_SLUG, isDemo: true }, select: { id: true } }));
  if (!found) return "missing";
  const members = await withTenant(
    found.id,
    (tx) => tx.membership.findMany({ where: { status: ACTIVE, role: { key: { in: [...DEMO_ROLES] } }, user: { isDemo: true } }, select: { role: { select: { key: true } } } }),
    { readOnly: true },
  );
  const roles = new Set(members.map((member) => member.role.key));
  return DEMO_ROLES.every((role) => roles.has(role)) ? "ready" : "missing";
}
