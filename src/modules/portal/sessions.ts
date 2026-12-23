import { LAST_SEEN_STEP_MINUTES } from "@/modules/identity/rules";
import { hashToken, newToken } from "@/modules/identity/secrets";
import { cookieValue } from "@/platform/auth/request";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { asSystem, findCompany, withTenant } from "@/platform/tenancy";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import { CUSTOMER_ACCESS, PORTAL_SESSION_COOKIE, PORTAL_SESSION_IDLE_DAYS, PORTAL_SESSION_MAX_DAYS } from "./rules";

// Sessions of customers in user_session, with subject_type `customer_account` and the company in tenant_id. The cookie
// holds a random token; the table holds only its hash. Staff sessions are `app_user` and never match here, and these
// never match the staff checks (sessionIn in src/modules/identity/sessions.ts).

const SUBJECT = "customer_account";
/** How long the cookie lives in the browser: as long as the session can. */
export const PORTAL_SESSION_MAX_AGE_SECONDS = (PORTAL_SESSION_MAX_DAYS * DAY_MS) / 1000;

/** Starts a session of a login of a customer. Returns the token for the cookie. */
export async function startPortalSession(tx: Transaction, session: { accountId: string; tenantId: string; device: string; ip: string | null; now: Date }): Promise<string> {
  const token = newToken();
  await tx.userSession.create({
    data: {
      id: newId(),
      tokenHash: hashToken(token),
      subjectType: SUBJECT,
      subjectId: session.accountId,
      tenantId: session.tenantId,
      deviceName: session.device,
      ip: session.ip,
      lastSeenAt: session.now,
      expiresAt: new Date(session.now.getTime() + PORTAL_SESSION_MAX_DAYS * DAY_MS),
      createdAt: session.now,
      updatedAt: session.now,
    },
  });
  return token;
}

/** The context of a signed-in customer: only the operations of `customer` and the public ones. */
export function customerContext(tenantId: string, customerId: string, sessionId: string, requestId: string, now: Date): RequestContext {
  return { tenantId, actor: { type: "customer", id: customerId }, requestId, now, sessionId, can: (permission) => permission === CUSTOMER_ACCESS || permission === "public" };
}

/**
 * The customer of a portal request, or null. Only a session of the company of the hostname counts: the session of a
 * customer of another company answers as no session (done when 2). A session ends after PORTAL_SESSION_IDLE_DAYS
 * without use; and at once when its login is disabled, or when merging or anonymising moved `sessions_ended_at`
 * past its start (done when 7).
 * Cost: one read of the company by its address, one system transaction with one read (and an update of the time of
 * last use at most every LAST_SEEN_STEP_MINUTES), and one tenant read of the login with its customer.
 */
export async function authenticatePortal(request: Request, now: Date = new Date()): Promise<RequestContext | null> {
  const token = cookieValue(request, PORTAL_SESSION_COOKIE);
  const slug = companySlugOfHost(requestHost(request));
  if (!token || !slug) return null;
  const company = await findCompany(slug);
  if (!company || company.status !== "active") return null;
  const session = await asSystem(async (tx) => {
    const found = await tx.userSession.findFirst({
      where: { tokenHash: hashToken(token), subjectType: SUBJECT, tenantId: company.id, endedAt: null, expiresAt: { gt: now }, lastSeenAt: { gt: new Date(now.getTime() - PORTAL_SESSION_IDLE_DAYS * DAY_MS) } },
      select: { id: true, subjectId: true, lastSeenAt: true, createdAt: true },
    });
    if (found && now.getTime() - found.lastSeenAt.getTime() >= LAST_SEEN_STEP_MINUTES * MINUTE_MS) {
      await tx.userSession.update({ where: { id: found.id }, data: { lastSeenAt: now, updatedAt: now } });
    }
    return found;
  });
  if (!session) return null;
  const account = await withTenant(company.id, (tx) =>
    tx.customerAccount.findUnique({
      where: { id: session.subjectId },
      select: { disabledAt: true, sessionsEndedAt: true, customer: { select: { id: true, mergedIntoId: true, anonymisedAt: true } } },
    }),
  );
  if (!account || account.disabledAt || account.customer.mergedIntoId || account.customer.anonymisedAt) return null;
  if (account.sessionsEndedAt && account.sessionsEndedAt >= session.createdAt) return null;
  return customerContext(company.id, account.customer.id, session.id, "", now);
}

/** Ends the session of a cookie on the host of its company, as sign-out does. */
export async function endPortalSession(token: string, now: Date = new Date()): Promise<void> {
  await asSystem((tx) => tx.userSession.updateMany({ where: { tokenHash: hashToken(token), subjectType: SUBJECT, endedAt: null }, data: { endedAt: now, updatedAt: now } }));
}
