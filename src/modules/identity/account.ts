import { countAttempt, resetAttempts, secondsLeft } from "@/platform/rate-limit";
import { asSystem, withTenant } from "@/platform/tenancy";
import { queueMessage } from "./messages";
import { t } from "@/ui/messages";
import { EMAIL_CHANGES_PER_LOGIN_HOUR, PASSWORD_CHECKS_PER_LOGIN, SIGN_IN_WINDOW_MINUTES } from "./rules";
import { emailProblem, fullNameProblem, normalEmail, passwordProblem, setPassword } from "./sign-in";
import { hashPassword, passwordMatches } from "./secrets";
import { endSessions, sessionsOf } from "./sessions";
import { HOUR_MS } from "@/platform/time/units";

// The operations of the account schema on the own login: docs/api/graphql/account.graphql and MVP-B3.

export interface AccountError {
  code: "VALIDATION" | "RATE_LIMITED";
  reason: string;
  message: string;
  field: string[] | null;
  details: { minutes: number } | null;
}

const fieldError = (field: string, reason: string, message: string): AccountError[] => [{ code: "VALIDATION", reason, message, field: [field], details: null }];

const SECONDS_PER_MINUTE = 60;
const PASSWORD_CHECK_WINDOW_MS = SIGN_IN_WINDOW_MINUTES * SECONDS_PER_MINUTE * 1000;

/** The error of a limit, with the minutes until its window ends. */
function tooMany(message: string, now: Date, windowMs: number): AccountError[] {
  const minutes = Math.ceil(secondsLeft(now, windowMs) / SECONDS_PER_MINUTE);
  return [{ code: "RATE_LIMITED", reason: "too_many_attempts", message, field: null, details: { minutes } }];
}

/**
 * Checks the current password of a login before a change. Every check is counted first, so requests at the same time
 * cannot pass the limit together; a correct one sets the count to zero. Returns the errors, or none if it is right.
 */
async function checkCurrentPassword(userId: string, current: string | null, now: Date): Promise<AccountError[]> {
  const key = `password-check:user:${userId}`;
  const { count, stored } = await asSystem(async (tx) => ({
    count: await countAttempt(tx, key, PASSWORD_CHECK_WINDOW_MS, now),
    stored: await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "password", subject: userId } }, select: { secretHash: true } }),
  }));
  if (count > PASSWORD_CHECKS_PER_LOGIN) return tooMany(t("authApi.tooManyWrongPasswords"), now, PASSWORD_CHECK_WINDOW_MS);
  if (!stored?.secretHash || !(await passwordMatches(stored.secretHash, current ?? ""))) return fieldError("current", "invalid", t("authApi.currentPasswordWrong"));
  await asSystem((tx) => resetAttempts(tx, key, PASSWORD_CHECK_WINDOW_MS, now));
  return [];
}

/**
 * The login with its sessions and companies. Memberships and company names are read with asSystem; the role name of
 * each company inside withTenant, because app_system may not read roles.
 * Cost: one system transaction for the login and its companies. Only if the operation asks for them: one more system
 * transaction for `hasPassword` and `sessions` together, and one short company transaction per company for roleName.
 * The switch of companies in the top bar of every page asks for none of them (#359).
 */
export async function readAccount(userId: string, currentSessionId: string | null, now: Date = new Date()) {
  const { user, memberships } = await asSystem(async (tx) => {
    const user = await tx.appUser.findUniqueOrThrow({ where: { id: userId } });
    const memberships = await tx.membership.findMany({
      where: { userId, status: { in: ["active", "suspended"] } },
      select: { id: true, tenantId: true, roleId: true, status: true, tenant: { select: { slug: true, legalName: true, status: true } } },
      orderBy: { createdAt: "asc" },
    });
    return { user, memberships };
  });
  let security: Promise<{ hasPassword: boolean; sessions: Awaited<ReturnType<typeof sessionsOf>> }> | undefined;
  // The password record and the sessions, read once when GraphQL first asks for one of them.
  const securityOf = () =>
    (security ??= asSystem(async (tx) => {
      const identity = await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "password", subject: userId } }, select: { id: true } });
      return { hasPassword: identity !== null, sessions: await sessionsOf(tx, userId, now) };
    }));
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    version: user.version,
    emailVerified: user.emailVerifiedAt !== null,
    isDemo: user.isDemo,
    // Read when GraphQL resolves the field, not before: the resolvers of hasPassword and sessions read these properties.
    get hasPassword(): Promise<boolean> {
      return securityOf().then((found) => found.hasPassword);
    },
    linkedProviders: [],
    get sessions() {
      return securityOf().then((found) =>
        found.sessions.map((session) => ({ id: session.id, device: session.deviceName ?? "", lastSeenAt: session.lastSeenAt, current: session.id === currentSessionId })),
      );
    },
    memberships: memberships.map((membership) => ({
      id: membership.id,
      tenantSlug: membership.tenant.slug,
      tenantName: membership.tenant.legalName,
      // Read when GraphQL resolves the field, not before: the resolver of roleName reads this property.
      get roleName(): Promise<string> {
        return withTenant(membership.tenantId, (tx) => tx.role.findUnique({ where: { id: membership.roleId }, select: { name: true } })).then((role) => role?.name ?? "");
      },
      // A company that is not active can only be read: the member sees it as suspended.
      status: membership.status === "active" && membership.tenant.status === "active" ? "ACTIVE" : "SUSPENDED",
    })),
    mfaEnabled: user.mfaEnrolledAt !== null,
    mfaRequired: false,
    factors: [],
    recoveryCodesLeft: 0,
    termsDue: [],
  };
}

/** accountSave: the name of the login. Saving the same name again gives the same result. */
export async function saveAccountName(userId: string, fullName: string, now: Date = new Date()): Promise<AccountError[]> {
  const name = fullName.trim();
  const problem = fullNameProblem(name);
  if (problem) return fieldError("fullName", problem, problem === "required" ? t("authApi.nameRequired") : t("authApi.nameTooLong"));
  await asSystem(async (tx) => {
    const user = await tx.appUser.findUniqueOrThrow({ where: { id: userId }, select: { fullName: true } });
    if (user.fullName !== name) await tx.appUser.update({ where: { id: userId }, data: { fullName: name, updatedAt: now, version: { increment: 1 } } });
  });
  return [];
}

/** passwordChange: needs the current password, within its limit. Ends all other sessions and reset links, and tells the address. */
export async function changeAccountPassword(userId: string, sessionId: string | null, current: string | null, next: string, now: Date = new Date()): Promise<AccountError[]> {
  const wrong = await checkCurrentPassword(userId, current, now);
  if (wrong.length > 0) return wrong;
  const problem = passwordProblem(next);
  if (problem) return fieldError("new", problem, t("authApi.newPasswordNotAllowed"));
  const secretHash = await hashPassword(next);
  await asSystem(async (tx) => {
    const user = await tx.appUser.findUniqueOrThrow({ where: { id: userId } });
    await setPassword(tx, userId, secretHash, now);
    await endSessions(tx, userId, now, sessionId ? { except: sessionId } : {});
    await queueMessage(tx, { template: "password-changed", email: user.email, userId, payload: { fullName: user.fullName } }, now);
  });
  return [];
}

/**
 * emailChange: sends a link to the new address. The email changes when its button is pressed. An address that has a
 * login gets "already registered" instead, and the answer does not tell. A login with a password needs it, within its
 * limit, so a stolen session alone cannot move the login to another address.
 */
export async function changeAccountEmail(userId: string, newEmail: string, current: string | null, now: Date = new Date()): Promise<AccountError[]> {
  const email = normalEmail(newEmail);
  const problem = emailProblem(email);
  if (problem) return fieldError("newEmail", problem, t("authApi.emailInvalid"));
  const hasPassword = await asSystem((tx) => tx.authIdentity.count({ where: { provider: "password", subject: userId } }));
  if (hasPassword > 0) {
    const wrong = await checkCurrentPassword(userId, current, now);
    if (wrong.length > 0) return wrong;
  }
  return asSystem(async (tx) => {
    const user = await tx.appUser.findUniqueOrThrow({ where: { id: userId } });
    if (email === user.email) return fieldError("newEmail", "same_email", t("authApi.sameEmail"));
    if ((await countAttempt(tx, `email-change:user:${userId}`, HOUR_MS, now)) > EMAIL_CHANGES_PER_LOGIN_HOUR) return tooMany(t("authApi.tooManyEmailChanges"), now, HOUR_MS);
    const other = await tx.appUser.findUnique({ where: { email }, select: { id: true } });
    if (other) await queueMessage(tx, { template: "already-registered", email, userId: other.id }, now);
    else await queueMessage(tx, { template: "verify-email", email, userId, payload: { fullName: user.fullName, newEmail: email } }, now);
    return [];
  });
}

/** sessionEnd: ends one session of the own login. Another login's session is left alone, with the same answer. */
export async function endAccountSession(userId: string, sessionId: string, now: Date = new Date()): Promise<AccountError[]> {
  await asSystem((tx) => endSessions(tx, userId, now, { only: sessionId }));
  return [];
}

/** sessionsEndOthers: ends every session of the own login but the current one. */
export async function endOtherAccountSessions(userId: string, currentSessionId: string | null, now: Date = new Date()): Promise<AccountError[]> {
  await asSystem((tx) => endSessions(tx, userId, now, currentSessionId ? { except: currentSessionId } : {}));
  return [];
}

/** The founder of a new company: the login with its email and name. */
export async function founderOf(userId: string) {
  return asSystem((tx) => tx.appUser.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, fullName: true } }));
}
