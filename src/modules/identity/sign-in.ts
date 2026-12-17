import { TERMS_VERSION } from "@/app/terms/version";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { attemptsOf, countAttempt, resetAttempts, secondsLeft } from "@/platform/rate-limit";
import { asSystem } from "@/platform/tenancy";
import { accepted, invalid, type AuthAnswer, type AuthRequest, type FieldError } from "./answers";
import { invitedEmail } from "@/modules/team/invitations";
import { queueMessage, type MessagePayload } from "./messages";
import {
  FULL_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SIGN_IN_ATTEMPTS,
  SIGN_IN_IP_ATTEMPTS,
  SIGN_IN_WINDOW_MINUTES,
  SIGN_UPS_PER_IP_HOUR,
} from "./rules";
import { hashPassword, hashToken, passwordMatches, spendPasswordCheck } from "./secrets";
import { endSessions, startSession } from "./sessions";

// The REST sign-in API under /auth, as in docs/api/openapi.yaml and MVP-B3 in docs/milestones/mvp/backend.md.
// The mock in src/mocks/auth.ts gives the same answers without a database.

const MS_PER_MINUTE = 60_000;
const SIGN_IN_WINDOW_MS = SIGN_IN_WINDOW_MINUTES * MS_PER_MINUTE;
const SIGN_UP_WINDOW_MS = 60 * MS_PER_MINUTE;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Longest email, as RFC 5321 allows. */
const EMAIL_MAX_LENGTH = 254;
/** The code of PostgreSQL for a broken unique rule, as Prisma reports it. */
const UNIQUE_VIOLATION = "P2002";

const MESSAGES: Record<string, string> = {
  required: "This field is needed.",
  invalid: "The value is not valid.",
  too_long: "The value is too long.",
  password_short: `The password needs ${PASSWORD_MIN_LENGTH} characters or more.`,
  terms_old: "The terms have changed. Load the page again.",
};

const fieldProblem = (field: string, reason: string): FieldError => ({ field, reason, message: MESSAGES[reason] ?? MESSAGES.invalid });

/** An email as stored: trimmed and in lower case. */
export const normalEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function emailProblem(email: string): string | null {
  if (!email) return "required";
  return email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email) ? "invalid" : null;
}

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

const tooMany = (retryAfter: number): AuthAnswer => ({ status: 429, code: "RATE_LIMITED", title: "Too many attempts.", retryAfter });

/** Stores the password of a login: the identity `password` with the login's own id as subject. */
async function setPassword(tx: Transaction, userId: string, secretHash: string, now: Date): Promise<void> {
  await tx.authIdentity.upsert({
    where: { provider_subject: { provider: "password", subject: userId } },
    create: { id: newId(), userId, provider: "password", subject: userId, secretHash, createdAt: now, updatedAt: now },
    update: { secretHash, updatedAt: now, version: { increment: 1 } },
  });
}

async function acceptTerms(tx: Transaction, userId: string, ip: string | null, tenantId: string | null, now: Date): Promise<void> {
  const known = await tx.termsAcceptance.findFirst({ where: { userId, tenantId, document: "terms", documentVersion: TERMS_VERSION }, select: { id: true } });
  if (!known) await tx.termsAcceptance.create({ data: { id: newId(), userId, tenantId, document: "terms", documentVersion: TERMS_VERSION, ip, createdAt: now } });
}

/**
 * POST /auth/sign-up. A known email answers like a new one: a verified login gets the email "already registered", an
 * unverified one takes the new name and password and gets a new link, so nobody can block or prepare another's login.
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
  if (errors.length > 0) return invalid("The sign-up has errors.", errors);

  if (request.ip) {
    const count = await asSystem((tx) => countAttempt(tx, `sign-up:ip:${request.ip}`, SIGN_UP_WINDOW_MS, now));
    if (count > SIGN_UPS_PER_IP_HOUR) return tooMany(secondsLeft(now, SIGN_UP_WINDOW_MS));
  }

  // Argon2id takes time and memory, so it runs before the transaction.
  const secretHash = await hashPassword(body.password as string);
  // The link of an invitation proves the email it was sent to: such a sign-up is verified and signed in at once.
  const invited = (await invitedEmail(body.invitation_token, now)) === email;
  const register = () =>
    asSystem(async (tx): Promise<string | null> => {
      const known = await tx.appUser.findUnique({ where: { email } });
      if (known?.emailVerifiedAt) {
        await queueMessage(tx, { template: "already-registered", email, userId: known.id }, now);
        return null;
      }
      const userId = known?.id ?? newId();
      const verified = invited ? { emailVerifiedAt: now } : {};
      if (known) {
        await tx.appUser.update({ where: { id: userId }, data: { fullName, ...verified, updatedAt: now, version: { increment: 1 } } });
      } else {
        await tx.appUser.create({ data: { id: userId, email, fullName, ...verified, createdAt: now, updatedAt: now } });
      }
      await setPassword(tx, userId, secretHash, now);
      await acceptTerms(tx, userId, request.ip, null, now);
      if (invited) return startSession(tx, userId, request.device, request.ip, now);
      await queueMessage(tx, { template: "verify-email", email, userId, payload: { fullName } }, now);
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
 * POST /auth/sign-in. 5 wrong attempts per email and 50 per IP within 15 minutes, then 429 with Retry-After.
 * A wrong password and an unknown email get the same answer, which never mentions verification.
 */
export async function signIn(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const email = normalEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const emailKey = `sign-in:email:${email}`;
  const ipKey = request.ip ? `sign-in:ip:${request.ip}` : null;

  const found = await asSystem(async (tx) => {
    if ((await attemptsOf(tx, emailKey, SIGN_IN_WINDOW_MS, now)) >= SIGN_IN_ATTEMPTS) return "limited" as const;
    if (ipKey && (await attemptsOf(tx, ipKey, SIGN_IN_WINDOW_MS, now)) >= SIGN_IN_IP_ATTEMPTS) return "limited" as const;
    const user = email ? await tx.appUser.findUnique({ where: { email } }) : null;
    const identity = user ? await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "password", subject: user.id } } }) : null;
    return { user, secretHash: identity?.secretHash ?? null };
  });
  if (found === "limited") return tooMany(secondsLeft(now, SIGN_IN_WINDOW_MS));

  const { user, secretHash } = found;
  let correct = false;
  if (user && secretHash && !user.disabledAt) correct = await passwordMatches(secretHash, password);
  else await spendPasswordCheck(password);

  return asSystem(async (tx) => {
    if (!correct || !user) {
      await countAttempt(tx, emailKey, SIGN_IN_WINDOW_MS, now);
      if (ipKey) await countAttempt(tx, ipKey, SIGN_IN_WINDOW_MS, now);
      return invalid("The email or the password is wrong.", [], "wrong_sign_in");
    }
    await resetAttempts(tx, emailKey, SIGN_IN_WINDOW_MS, now);
    if (!user.emailVerifiedAt) return { status: 200, body: { status: "email_unverified" } } satisfies AuthAnswer;
    await tx.authIdentity.update({ where: { provider_subject: { provider: "password", subject: user.id } }, data: { lastUsedAt: now } });
    const token = await startSession(tx, user.id, request.device, request.ip, now);
    return { status: 200, body: { status: "signed_in" }, session: { id: token } } satisfies AuthAnswer;
  });
}

/** Takes a link once, before it expires. Returns the token row, or null. */
async function takeLink(tx: Transaction, token: string, purpose: "verify_email" | "reset_password", now: Date) {
  if (!token) return null;
  const row = await tx.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.purpose !== purpose || row.subjectType !== "app_user" || row.usedAt || row.expiresAt <= now) return null;
  // Taking the link in one statement makes a second use at the same time fail.
  const taken = await tx.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now, updatedAt: now } });
  return taken.count === 1 ? row : null;
}

const linkInvalid = () => invalid("The link no longer works.", [], "link_invalid");

/**
 * POST /auth/verify-email: the button behind the link. Verifies the email, or makes a changed email active and tells
 * the old address, then signs the person in. Opening the page alone changes nothing.
 */
export async function verifyEmail(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  return asSystem(async (tx) => {
    const link = await takeLink(tx, text(body.token), "verify_email", now);
    const user = link && (await tx.appUser.findUnique({ where: { id: link.subjectId } }));
    if (!link || !user || user.disabledAt) return linkInvalid();
    // The link of a changed email has the id of its email, whose payload holds the new address.
    const message = await tx.accountMessage.findUnique({ where: { id: link.id }, select: { payload: true } });
    const newEmail = (message?.payload as MessagePayload | null)?.newEmail;
    if (newEmail && newEmail !== user.email) {
      if (await tx.appUser.findUnique({ where: { email: newEmail }, select: { id: true } })) return linkInvalid();
      await queueMessage(tx, { template: "email-changed", email: user.email, userId: user.id, payload: { fullName: user.fullName } }, now);
      await tx.appUser.update({ where: { id: user.id }, data: { email: newEmail, emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
    } else if (!user.emailVerifiedAt) {
      await tx.appUser.update({ where: { id: user.id }, data: { emailVerifiedAt: now, updatedAt: now, version: { increment: 1 } } });
    }
    const token = await startSession(tx, user.id, request.device, request.ip, now);
    return { status: 200, body: { status: "signed_in" }, session: { id: token } } satisfies AuthAnswer;
  });
}

/** POST /auth/verify-email/resend. Always 202; only an unverified login gets a new link, within the limit of emails. */
export async function resendVerification(body: Record<string, unknown>, _request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const email = normalEmail(body.email);
  if (email) {
    await asSystem(async (tx) => {
      const user = await tx.appUser.findUnique({ where: { email } });
      if (user && !user.emailVerifiedAt) await queueMessage(tx, { template: "verify-email", email, userId: user.id, payload: { fullName: user.fullName } }, now);
    });
  }
  return accepted();
}

/** POST /auth/password/forgot. Always 202, so the answer does not tell whether an email has a login. */
export async function forgotPassword(body: Record<string, unknown>, _request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const email = normalEmail(body.email);
  if (email) {
    await asSystem(async (tx) => {
      const user = await tx.appUser.findUnique({ where: { email } });
      if (user && !user.disabledAt) await queueMessage(tx, { template: "reset-password", email, userId: user.id, payload: { fullName: user.fullName } }, now);
    });
  }
  return accepted();
}

/** POST /auth/password/reset. Sets the password, ends all sessions, tells the address, and signs in on this device. */
export async function resetPassword(body: Record<string, unknown>, request: AuthRequest, now: Date = new Date()): Promise<AuthAnswer> {
  const problem = passwordProblem(body.password);
  if (problem) return invalid("The password has errors.", [fieldProblem("password", problem)]);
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
