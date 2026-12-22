import { TERMS_VERSION } from "@/app/terms/version";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { countAttempt, forgetAttempt, ipSubject, resetAttempts, secondsLeft } from "@/platform/rate-limit";
import { safeReturnTo } from "@/platform/pages/return-to";
import { asSystem } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import { accepted, fieldProblem, invalid, tooManyAttempts, type AuthAnswer, type AuthRequest, type FieldError } from "./answers";
import { invitedEmail } from "@/modules/team/invitations";
import { queueMessage, type MessagePayload } from "./messages";
import {
  FULL_NAME_MAX_LENGTH,
  LINK_REQUESTS_PER_IP_HOUR,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SIGN_IN_ATTEMPTS,
  SIGN_IN_EMAIL_ATTEMPTS,
  SIGN_IN_IP_ATTEMPTS,
  SIGN_IN_WINDOW_MINUTES,
  SIGN_UPS_PER_IP_HOUR,
  emailProblem,
  normalEmail,
} from "./rules";
import { hashPassword, hashToken, passwordMatches, spendPasswordCheck } from "./secrets";
import { endSessions, startSession } from "./sessions";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";

// The REST sign-in API under /auth, as in docs/api/openapi.yaml and MVP-B3 in docs/milestones/mvp/backend.md.
// The mock in src/mocks/auth.ts gives the same answers without a database.

const SIGN_IN_WINDOW_MS = SIGN_IN_WINDOW_MINUTES * MINUTE_MS;
const SIGN_UP_WINDOW_MS = HOUR_MS;
/** The code of PostgreSQL for a broken unique rule, as Prisma reports it. */
const UNIQUE_VIOLATION = "P2002";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export { emailProblem, normalEmail };

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length === 0) return "required";
  if (password.length < PASSWORD_MIN_LENGTH) return "password_short";
  if (password.length > PASSWORD_MAX_LENGTH) return "too_long";
  return null;
}

export function fullNameProblem(fullName: string): string | null {
  if (!fullName) return "required";
  return fullName.length > FULL_NAME_MAX_LENGTH ? "too_long" : null;
}

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === UNIQUE_VIOLATION;

/**
 * Sets the password of a login, and ends its open links for a new password: one sent before the change would
 * otherwise still replace the new password, for whoever reads the mailbox. Cost: one upsert and one update.
 */
export async function setPassword(tx: Transaction, userId: string, secretHash: string, now: Date): Promise<void> {
  await tx.authIdentity.upsert({
    where: { provider_subject: { provider: "password", subject: userId } },
    create: { id: newId(), userId, provider: "password", subject: userId, secretHash, createdAt: now, updatedAt: now },
    update: { secretHash, updatedAt: now, version: { increment: 1 } },
  });
  await tx.authToken.updateMany({
    where: { purpose: "reset_password", subjectType: "app_user", subjectId: userId, usedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now, updatedAt: now },
  });
}

async function acceptTerms(tx: Transaction, userId: string, ip: string | null, tenantId: string | null, now: Date): Promise<void> {
  const known = await tx.termsAcceptance.findFirst({ where: { userId, tenantId, document: "terms", documentVersion: TERMS_VERSION }, select: { id: true } });
  if (!known) await tx.termsAcceptance.create({ data: { id: newId(), userId, tenantId, document: "terms", documentVersion: TERMS_VERSION, ip, createdAt: now } });
}

/**
 * POST /auth/sign-up. A known email answers like a new one: a verified login gets the email "already registered". An
 * unverified one keeps its password and gets a new link that holds the new name and password; its button asks for that
 * password and sets it. So nobody can block another's login, and nobody can set a password with another's click.
 */
export async function signUp(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const email = normalEmail(body.email);
  const fullName = text(body.full_name);
  const errors: FieldError[] = [];
  const nameProblem = fullNameProblem(fullName);
  if (nameProblem) errors.push(fieldProblem("full_name", nameProblem));
  const mailProblem = emailProblem(email);
  if (mailProblem) errors.push(fieldProblem("email", mailProblem));
  const secretProblem = passwordProblem(body.password);
  if (secretProblem) errors.push(fieldProblem("password", secretProblem));
  if (body.terms_version !== TERMS_VERSION) errors.push(fieldProblem("terms_version", "terms_old"));
  if (errors.length > 0) return invalid(t("authApi.signUpErrors"), errors);

  const count = await asSystem((tx) => countAttempt(tx, `sign-up:ip:${ipSubject(request.ip)}`, SIGN_UP_WINDOW_MS, now));
  if (count > SIGN_UPS_PER_IP_HOUR) return tooManyAttempts(secondsLeft(now, SIGN_UP_WINDOW_MS));

  // Argon2id takes time and memory, so it runs before the transaction.
  const secretHash = await hashPassword(body.password as string);
  // The link of an invitation proves the email it was sent to: such a sign-up is verified and signed in at once.
  const invited = (await invitedEmail(body.invitation_token, now)) === email;
  // The page the person came from, so the confirm link leads back there; only a page of the app (#169).
  const next = safeReturnTo(typeof body.next === "string" ? body.next : null);
  const register = () =>
    asSystem(async (tx): Promise<string | null> => {
      const known = await tx.appUser.findUnique({ where: { email } });
      if (known?.emailVerifiedAt) {
        await queueMessage(tx, { template: "already-registered", email, userId: known.id }, now);
        return null;
      }
      const userId = known?.id ?? newId();
      if (invited) {
        if (known) await tx.appUser.update({ where: { id: userId }, data: { fullName, emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
        else await tx.appUser.create({ data: { id: userId, email, fullName, emailVerifiedAt: now, createdAt: now, updatedAt: now } });
        await setPassword(tx, userId, secretHash, now);
        await acceptTerms(tx, userId, request.ip, null, now);
        return startSession(tx, userId, request.device, request.ip, now);
      }
      // A known login keeps its name and password until the link of this sign-up is pressed.
      if (!known) {
        await tx.appUser.create({ data: { id: userId, email, fullName, createdAt: now, updatedAt: now } });
        await setPassword(tx, userId, secretHash, now);
      }
      await acceptTerms(tx, userId, request.ip, null, now);
      await queueMessage(tx, { template: "verify-email", email, userId, payload: { fullName, secretHash, ...(next ? { next } : {}) } }, now);
      return null;
    });
  let token: string | null;
  try {
    token = await register();
  } catch (error) {
    // Two sign-ups with the same new email at once: the second finds the login of the first and goes the known way.
    if (!isUniqueViolation(error)) throw error;
    token = await register();
  }
  if (token) return { status: 201, body: { status: "signed_in" }, session: { id: token } };
  return { status: 201, body: { status: "email_unverified" } };
}

/**
 * POST /auth/sign-in. 5 wrong attempts per email and IP, 50 per email from all IPs and 50 per IP within 15 minutes,
 * then 429 with Retry-After.
 * A wrong password and an unknown email get the same answer, which never mentions verification.
 * Every attempt is counted before the password is checked, so requests at the same time cannot pass the limit together.
 * Cost: two transactions with three counts, and one Argon2id check if the attempt is within the limits.
 */
export async function signIn(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const email = normalEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const ip = ipSubject(request.ip);
  const emailIpKey = `sign-in:email-ip:${email}:${ip}`;
  const emailKey = `sign-in:email:${email}`;
  const ipKey = `sign-in:ip:${ip}`;

  const found = await asSystem(async (tx) => {
    const byEmailAndIp = await countAttempt(tx, emailIpKey, SIGN_IN_WINDOW_MS, now);
    const byEmail = await countAttempt(tx, emailKey, SIGN_IN_WINDOW_MS, now);
    const byIp = await countAttempt(tx, ipKey, SIGN_IN_WINDOW_MS, now);
    if (byEmailAndIp > SIGN_IN_ATTEMPTS || byEmail > SIGN_IN_EMAIL_ATTEMPTS || byIp > SIGN_IN_IP_ATTEMPTS) return "limited" as const;
    const user = email ? await tx.appUser.findUnique({ where: { email } }) : null;
    const identity = user ? await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "password", subject: user.id } } }) : null;
    return { user, secretHash: identity?.secretHash ?? null };
  });
  if (found === "limited") return tooManyAttempts(secondsLeft(now, SIGN_IN_WINDOW_MS));

  const { user, secretHash } = found;
  let correct = false;
  // A demo login opens only through /auth/demo, even if a password were stored for it (PILOT-B11).
  if (user && secretHash && !user.disabledAt && !user.isDemo) correct = await passwordMatches(secretHash, password);
  else await spendPasswordCheck(password);

  if (!correct || !user) return invalid(t("authApi.wrongSignIn"), [], "wrong_sign_in");
  return asSystem(async (tx) => {
    await resetAttempts(tx, emailIpKey, SIGN_IN_WINDOW_MS, now);
    await resetAttempts(tx, emailKey, SIGN_IN_WINDOW_MS, now);
    // The IP keeps the wrong attempts of others behind it, such as in an office; only this correct one is taken back.
    await forgetAttempt(tx, ipKey, SIGN_IN_WINDOW_MS, now);
    if (!user.emailVerifiedAt) return { status: 200, body: { status: "email_unverified" } } satisfies AuthAnswer;
    await tx.authIdentity.update({ where: { provider_subject: { provider: "password", subject: user.id } }, data: { lastUsedAt: now } });
    const token = await startSession(tx, user.id, request.device, request.ip, now);
    return { status: 200, body: { status: "signed_in" }, session: { id: token } } satisfies AuthAnswer;
  });
}

/** The token row of a link that still works, without taking it, or null. */
async function openLink(tx: Transaction, token: string, purpose: "verify_email" | "reset_password", now: Date) {
  if (!token) return null;
  const row = await tx.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
  return row && row.purpose === purpose && row.subjectType === "app_user" && !row.usedAt && row.expiresAt > now ? row : null;
}

/** Takes a link once, before it expires. Returns the token row, or null. */
async function takeLink(tx: Transaction, token: string, purpose: "verify_email" | "reset_password", now: Date) {
  const row = await openLink(tx, token, purpose, now);
  if (!row) return null;
  // Taking the link in one statement makes a second use at the same time fail.
  const taken = await tx.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now, updatedAt: now } });
  return taken.count === 1 ? row : null;
}

const linkInvalid = () => invalid(t("authApi.linkInvalid"), [], "link_invalid");

/** The payload of the email of a link: the token row has the id of its email. */
async function payloadOf(tx: Transaction, linkId: string): Promise<MessagePayload> {
  const message = await tx.accountMessage.findUnique({ where: { id: linkId }, select: { payload: true } });
  return (message?.payload as MessagePayload | null) ?? {};
}

/**
 * True if the link of "Confirm your email" belongs to a sign-up, so its button asks for the password of that sign-up.
 * Reads only: opening the page changes nothing.
 */
export async function verifyLinkAsksPassword(token: string, now: Date = new Date()): Promise<boolean> {
  return asSystem(async (tx) => {
    const link = await openLink(tx, token, "verify_email", now);
    return link !== null && Boolean((await payloadOf(tx, link.id)).secretHash);
  });
}

/**
 * Checks the password typed on the page of a sign-up link against the hash of that sign-up, within SIGN_IN_ATTEMPTS
 * per link. Returns the answer of a refusal, or null if the password is right or the link needs none.
 */
async function signUpPasswordProblem(token: string, password: unknown, now: Date): Promise<AuthAnswer | null> {
  const pending = await asSystem(async (tx) => {
    const link = await openLink(tx, token, "verify_email", now);
    const secretHash = link && (await payloadOf(tx, link.id)).secretHash;
    return link && secretHash ? { linkId: link.id, secretHash } : null;
  });
  if (!pending) return null;
  if (typeof password !== "string" || password.length === 0) return invalid(t("authApi.passwordNeeded"), [fieldProblem("password", "required")]);
  const tries = await asSystem((tx) => countAttempt(tx, `verify-email:link:${pending.linkId}`, SIGN_IN_WINDOW_MS, now));
  if (tries > SIGN_IN_ATTEMPTS) return tooManyAttempts(secondsLeft(now, SIGN_IN_WINDOW_MS));
  if (await passwordMatches(pending.secretHash, password)) return null;
  return invalid(t("authApi.passwordWrong"), [fieldProblem("password", "wrong_password")]);
}

/**
 * POST /auth/verify-email: the button behind the link. Verifies the email, or makes a changed email active and tells
 * the old address, then signs the person in. The link of a sign-up needs the password of that sign-up, and sets it
 * with the name of that sign-up. Opening the page alone changes nothing.
 */
export async function verifyEmail(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const token = text(body.token);
  const refused = await signUpPasswordProblem(token, body.password, now);
  if (refused) return refused;
  // A sign-up may take the new address between the check below and the update: then nothing is changed, as for a taken one.
  return verifyLink(token, request, now).catch((error: unknown) => {
    if (!isUniqueViolation(error)) throw error;
    return linkInvalid();
  });
}

/** Takes the link of "Confirm your email" and does what it is for, in one transaction. */
function verifyLink(token: string, request: AuthRequest, now: Date): Promise<AuthAnswer> {
  return asSystem(async (tx) => {
    const link = await takeLink(tx, token, "verify_email", now);
    const user = link && (await tx.appUser.findUnique({ where: { id: link.subjectId } }));
    if (!link || !user || user.disabledAt) return linkInvalid();
    const { newEmail, secretHash, fullName } = await payloadOf(tx, link.id);
    if (newEmail && newEmail !== user.email) {
      if (await tx.appUser.findUnique({ where: { email: newEmail }, select: { id: true } })) return linkInvalid();
      await queueMessage(tx, { template: "email-changed", email: user.email, userId: user.id, payload: { fullName: user.fullName } }, now);
      await tx.appUser.update({ where: { id: user.id }, data: { email: newEmail, emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
    } else if (secretHash && !user.emailVerifiedAt) {
      // The password was checked against this hash before the link was taken.
      await setPassword(tx, user.id, secretHash, now);
      await tx.appUser.update({ where: { id: user.id }, data: { fullName: fullName ?? user.fullName, emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
      // The used link needs no hash any more; the row stays for the history of emails.
      await tx.accountMessage.update({ where: { id: link.id }, data: { payload: { fullName }, updatedAt: now } });
    } else if (!user.emailVerifiedAt) {
      await tx.appUser.update({ where: { id: user.id }, data: { emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
    }
    const session = await startSession(tx, user.id, request.device, request.ip, now);
    return { status: 200, body: { status: "signed_in" }, session: { id: session } } satisfies AuthAnswer;
  });
}

/** Counts a request for a link per IP. Returns the answer 429 above LINK_REQUESTS_PER_IP_HOUR, otherwise null. */
async function linkRequestLimited(action: string, request: AuthRequest, now: Date): Promise<AuthAnswer | null> {
  const count = await asSystem((tx) => countAttempt(tx, `${action}:ip:${ipSubject(request.ip)}`, HOUR_MS, now));
  return count > LINK_REQUESTS_PER_IP_HOUR ? tooManyAttempts(secondsLeft(now, HOUR_MS)) : null;
}

/**
 * POST /auth/verify-email/resend. 202 within the limit per IP, whether the email has a login or not; only an unverified
 * login gets a new link, within the limit of emails. The link asks for the current password of the login.
 */
export async function resendVerification(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const limited = await linkRequestLimited("resend-verification", request, now);
  if (limited) return limited;
  const email = normalEmail(body.email);
  if (email) {
    await asSystem(async (tx) => {
      const user = await tx.appUser.findUnique({ where: { email } });
      if (!user || user.emailVerifiedAt) return;
      // The new link asks for the password that sign-in already knows for this login.
      const identity = await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "password", subject: user.id } }, select: { secretHash: true } });
      const secretHash = identity?.secretHash ?? undefined;
      await queueMessage(tx, { template: "verify-email", email, userId: user.id, payload: { fullName: user.fullName, secretHash } }, now);
    });
  }
  return accepted();
}

/** POST /auth/password/forgot. 202 within the limit per IP, so the answer does not tell whether an email has a login. */
export async function forgotPassword(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const limited = await linkRequestLimited("forgot-password", request, now);
  if (limited) return limited;
  const email = normalEmail(body.email);
  if (email) {
    await asSystem(async (tx) => {
      const user = await tx.appUser.findUnique({ where: { email } });
      // A demo login gets no email: its address is invented, and it has no password to reset (PILOT-B11).
      if (user && !user.disabledAt && !user.isDemo) await queueMessage(tx, { template: "reset-password", email, userId: user.id, payload: { fullName: user.fullName } }, now);
    });
  }
  return accepted();
}

/**
 * POST /auth/password/reset. Sets the password, ends all sessions, tells the address, and signs in on this device.
 * Cost: one read of the link, then one Argon2id hash and one transaction only for a link that works.
 */
export async function resetPassword(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const problem = passwordProblem(body.password);
  if (problem) return invalid(t("authApi.passwordErrors"), [fieldProblem("password", problem)]);
  // Argon2id costs 19 MiB and real time, and this address has no limit per IP: a link that does not work costs one read.
  if (!(await asSystem((tx) => openLink(tx, text(body.token), "reset_password", now)))) return linkInvalid();
  const secretHash = await hashPassword(body.password as string);
  return asSystem(async (tx) => {
    const link = await takeLink(tx, text(body.token), "reset_password", now);
    const user = link && (await tx.appUser.findUnique({ where: { id: link.subjectId } }));
    if (!link || !user || user.disabledAt) return linkInvalid();
    await setPassword(tx, user.id, secretHash, now);
    await endSessions(tx, user.id, now);
    // The link reached the address, so the email is verified too.
    if (!user.emailVerifiedAt) await tx.appUser.update({ where: { id: user.id }, data: { emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
    await queueMessage(tx, { template: "password-changed", email: user.email, userId: user.id, payload: { fullName: user.fullName } }, now);
    const token = await startSession(tx, user.id, request.device, request.ip, now);
    return { status: 200, body: { status: "signed_in" }, session: { id: token } } satisfies AuthAnswer;
  });
}
