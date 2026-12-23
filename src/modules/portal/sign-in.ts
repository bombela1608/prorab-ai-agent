import { ADDRESS_EMAILS_PER_HOUR, LINK_REQUESTS_PER_IP_HOUR, emailProblem, normalEmail } from "@/modules/identity/rules";
import { hashToken, newToken } from "@/modules/identity/secrets";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { newId } from "@/platform/ids";
import { countAttempt, ipSubject, secondsLeft } from "@/platform/rate-limit";
import { asSystem, findCompany, withTenant } from "@/platform/tenancy";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { signInCustomer, SIGN_IN_ACCESS } from "./commands";
import { digestMatches, keyedDigest } from "./digest";
import { CONFIRMS_PER_IP_MINUTE, DISPLAY_NAME_MAX, SIGN_IN_CODE_ATTEMPTS, SIGN_IN_LINK_MINUTES, TERMS_VERSION_MAX } from "./rules";
import { startPortalSession } from "./sessions";

// The sign-in of a customer to the portal of a company by a link or a code in an email (PILOT-B7). The request stores a
// token row in auth_token with the address, the company and the browser, and queues the email in account_message. The
// worker makes the link and the code when it sends (send-messages.ts), so no table holds a usable secret.

/** The purpose and subject of the token of a customer's sign-in in auth_token. */
const PURPOSE = "magic_link";
const SUBJECT = "customer_account";
/** The email of the sign-in, as in the table of PILOT-B7. */
export const SIGN_IN_TEMPLATE = "customer-sign-in";

/** An answer of the REST paths: a status and a body, or a problem with a code from docs/api/README.md. */
export type PortalAnswer =
  | { status: 200 | 202 | 204; body?: unknown; session?: string; browser?: string; endSession?: boolean }
  | { status: 400 | 403 | 404 | 429; code: string; reason?: string; title: string; field?: string; retryAfter?: number };

const notFound: PortalAnswer = { status: 404, code: "NOT_FOUND", title: "No company here." };
/** The same answer for a wrong, used or old link and code, so it tells nothing about the address. */
const wrongCode: PortalAnswer = { status: 400, code: "VALIDATION", reason: "code_invalid", title: "The link or code does not work. Ask for a new one." };

/** The company of the host, if it serves a portal: active, and not the demo company (companySlugOfHost refuses its hosts). */
async function companyOf(slug: string | null) {
  const company = slug ? await findCompany(slug) : null;
  return company && company.status === "active" ? company : null;
}

/** What the request of a link knows about its sender. `browser` is the value of PORTAL_BROWSER_COOKIE, if any. */
export interface SignInRequest {
  slug: string | null;
  ip: string | null;
  browser: string | null;
  device: string;
}

/**
 * `POST /auth/magic-link`: always 202 for a valid address, also for an unknown, archived or removed one, and above the
 * limit of ADDRESS_EMAILS_PER_HOUR. An unknown address gets the email too: it is a new customer. The answer for a login
 * that was disabled is the same, and nothing is sent. Above LINK_REQUESTS_PER_IP_HOUR from one IP the answer is 429.
 * Cost: one system transaction with two upserts of rate_limit, one tenant read of the login, and one system
 * transaction with an update and two inserts.
 */
export async function requestSignIn(body: Record<string, unknown>, request: SignInRequest, now: Date = new Date()): Promise<PortalAnswer> {
  const company = await companyOf(request.slug);
  if (!company) return notFound;
  const email = normalEmail(body.email);
  const problem = emailProblem(email);
  if (problem) return { status: 400, code: "VALIDATION", reason: problem, title: "Write a valid email.", field: "email" };
  const counted = await asSystem(async (tx) => ({
    ip: await countAttempt(tx, `portal-link-ip:${ipSubject(request.ip)}`, HOUR_MS, now),
    address: await countAttempt(tx, `portal-link:${company.id}:${email}`, HOUR_MS, now),
  }));
  if (counted.ip > LINK_REQUESTS_PER_IP_HOUR) return { status: 429, code: "RATE_LIMITED", title: "Too many requests. Try again later.", retryAfter: secondsLeft(now, HOUR_MS) };
  // The browser that asks keeps its mark for the code; a new browser gets one.
  const browser = request.browser ?? newToken();
  const accepted: PortalAnswer = { status: 202, body: { received: true }, browser };
  if (counted.address > ADDRESS_EMAILS_PER_HOUR) return accepted;
  const account = await withTenant(company.id, (tx) => tx.customerAccount.findUnique({ where: { tenantId_email: { tenantId: company.id, email } }, select: { id: true, disabledAt: true } }));
  const send = !account?.disabledAt;
  await asSystem(async (tx) => {
    // A new link ends the earlier ones of the address, so only the newest code counts its attempts.
    await tx.authToken.updateMany({
      where: { purpose: PURPOSE, subjectType: SUBJECT, tenantId: company.id, email, usedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now, updatedAt: now },
    });
    const tokenId = newId();
    // The real token and code are made by the worker; until then the row holds the hash of a token nobody knows.
    await tx.authToken.create({
      data: {
        id: tokenId,
        tokenHash: hashToken(newToken()),
        purpose: PURPOSE,
        subjectType: SUBJECT,
        // A new customer's login gets this id when the email is confirmed.
        subjectId: account?.id ?? newId(),
        tenantId: company.id,
        email,
        browserHash: keyedDigest(browser),
        expiresAt: send ? new Date(now.getTime() + SIGN_IN_LINK_MINUTES * MINUTE_MS) : now,
        createdAt: now,
        updatedAt: now,
      },
    });
    if (send) {
      await tx.accountMessage.create({
        data: { id: tokenId, email, template: SIGN_IN_TEMPLATE, locale: "en-US", payload: { tenantId: company.id, slug: company.slug }, dedupKey: tokenId, createdAt: now, updatedAt: now },
      });
    }
  });
  return accepted;
}

/** The token row of a link, or of a code from this browser; or the problem to answer. Counts a wrong code. */
async function tokenOf(tenantId: string, body: Record<string, unknown>, browser: string | null, now: Date) {
  return asSystem(async (tx) => {
    if (typeof body.token === "string" && body.token) {
      const row = await tx.authToken.findFirst({ where: { tokenHash: hashToken(body.token), purpose: PURPOSE, subjectType: SUBJECT, tenantId } });
      return row && row.usedAt === null && row.expiresAt > now ? row : null;
    }
    const email = normalEmail(body.email);
    const code = typeof body.code === "string" ? body.code : "";
    if (!email || !code) return null;
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      select id from auth_token
      where purpose = ${PURPOSE} and subject_type = ${SUBJECT} and tenant_id = ${tenantId}::uuid and email = ${email}
        and used_at is null and expires_at > ${now} and code_hash is not null
      order by created_at desc limit 1 for update`;
    if (!row) return null;
    const token = await tx.authToken.findUniqueOrThrow({ where: { id: row.id } });
    // After SIGN_IN_CODE_ATTEMPTS wrong codes even the right one is refused (done when 4).
    if (token.attempts >= SIGN_IN_CODE_ATTEMPTS) return null;
    if (browser && digestMatches(token.browserHash, browser) && digestMatches(token.codeHash, code)) return token;
    await tx.authToken.update({ where: { id: token.id }, data: { attempts: { increment: 1 }, updatedAt: now } });
    return null;
  });
}

/** Context of the sign-in command: a customer without a session yet, acting for the company of the host. */
function signInContext(tenantId: string, requestId: string, now: Date): RequestContext {
  return { tenantId, actor: { type: "customer", id: null }, requestId, now, can: (permission) => permission === SIGN_IN_ACCESS };
}

/**
 * `POST /auth/magic-link/confirm` with the token of the link, or with the email and the code from the browser that asked
 * for it. A new customer also sends `display_name`; until then the answer is VALIDATION for it, and the link or code
 * stays valid. Using the link or the code ends both. Signs in with a session of PORTAL_SESSION_MAX_DAYS.
 * Above CONFIRMS_PER_IP_MINUTE from one IP the answer is 429.
 * Cost: one upsert of rate_limit, one system transaction to find the token, one tenant transaction to read the login and the customers of the
 * address, the sign-in command, and one system transaction for the token and the session.
 */
export async function confirmSignIn(body: Record<string, unknown>, request: SignInRequest & { requestId: string }, now: Date = new Date()): Promise<PortalAnswer> {
  const company = await companyOf(request.slug);
  if (!company) return notFound;
  // Guessing is hopeless against the limits of a token, but each try costs database work, so one IP gets a limit too.
  const tries = await asSystem((tx) => countAttempt(tx, `portal-confirm-ip:${ipSubject(request.ip)}`, MINUTE_MS, now));
  if (tries > CONFIRMS_PER_IP_MINUTE) return { status: 429, code: "RATE_LIMITED", title: "Too many requests. Try again later.", retryAfter: secondsLeft(now, MINUTE_MS) };
  const terms = typeof body.terms_version === "string" ? body.terms_version.trim() : "";
  if (!terms || terms.length > TERMS_VERSION_MAX) return { status: 400, code: "VALIDATION", reason: terms ? "too_long" : "required", title: "Accept the terms to sign in.", field: "terms_version" };
  const token = await tokenOf(company.id, body, request.browser, now);
  if (!token) return wrongCode;
  const email = token.email!;
  const known = await withTenant(company.id, async (tx) => ({
    account: await tx.customerAccount.findUnique({ where: { tenantId_email: { tenantId: company.id, email } }, select: { id: true, disabledAt: true } }),
    customers: await tx.customer.count({ where: { mergedIntoId: null, anonymisedAt: null, archivedAt: null, contacts: { some: { kind: "email", valueNormalized: email } } } }),
  }));
  if (known.account?.disabledAt) return wrongCode;
  const name = typeof body.display_name === "string" ? body.display_name.trim() : "";
  if (!known.account && known.customers !== 1) {
    if (!name) return { status: 400, code: "VALIDATION", reason: "required", title: "Write your name.", field: "display_name" };
    if (name.length > DISPLAY_NAME_MAX) return { status: 400, code: "VALIDATION", reason: "too_long", title: `The name has more than ${DISPLAY_NAME_MAX} characters.`, field: "display_name" };
  }
  // The token is used before the login changes: a second request with the same link or code gets wrongCode.
  const claimed = await asSystem((tx) => tx.authToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: now, updatedAt: now } }));
  if (claimed.count !== 1) return wrongCode;
  const result = await executeCommand(signInCustomer, signInContext(company.id, request.requestId, now), { accountId: token.subjectId, email, displayName: name || null, termsVersion: terms }, { idempotencyKey: newId() });
  if (!result.ok) return wrongCode;
  const session = await asSystem((tx) => startPortalSession(tx, { accountId: result.value.accountId, tenantId: company.id, device: request.device, ip: request.ip, now }));
  return { status: 200, body: { status: "signed_in" }, session };
}
