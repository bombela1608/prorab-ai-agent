// Rules of logins that both the pages and the server use. See docs/milestones/mvp/backend.md#mvp-b3-sign-up-and-sign-in.

/** Shortest password. Long passwords are safer than mixed characters, so only the length is checked. */
export const PASSWORD_MIN_LENGTH = 12;
/** Longest password. Argon2id works on the whole text, so a limit keeps one sign-in from costing too much. */
export const PASSWORD_MAX_LENGTH = 128;
/** Longest name of a person. */
export const FULL_NAME_MAX_LENGTH = 200;

/** How long the link of "Confirm your email" works. */
/** An hour in milliseconds, for the windows of the limits and the lifetimes of links. */
export const HOUR_MS = 3_600_000;

export const VERIFY_LINK_HOURS = 24;
/** How long the link of "Set a new password" works. Shorter, because it gives access to the login. */
export const RESET_LINK_HOURS = 1;
/** How long the page waits before it offers to send the same link again. */
export const RESEND_WAIT_SECONDS = 60;

/**
 * Wrong sign-ins per email and IP within SIGN_IN_WINDOW_MINUTES before the answer is 429. Counted with the IP, so who
 * guesses from one address cannot lock the owner of the email out.
 */
export const SIGN_IN_ATTEMPTS = 5;
export const SIGN_IN_WINDOW_MINUTES = 15;
/**
 * Wrong sign-ins per email from all IPs together within SIGN_IN_WINDOW_MINUTES. It stops guessing spread over many
 * addresses: 50 guesses in 15 minutes stay far below what a 12-character password needs. Ten times SIGN_IN_ATTEMPTS,
 * so the owner is locked out only by an attack from at least ten addresses.
 */
export const SIGN_IN_EMAIL_ATTEMPTS = 50;
/**
 * Wrong current passwords per login within SIGN_IN_WINDOW_MINUTES, for changes that ask for it. A stolen session could
 * otherwise guess the password without the limits of sign-in.
 */
export const PASSWORD_CHECKS_PER_LOGIN = 5;
/** Wrong sign-ins per IP within SIGN_IN_WINDOW_MINUTES. Higher than per email, because an office shares one address. */
export const SIGN_IN_IP_ATTEMPTS = 50;
/**
 * Emails that anyone can cause to one address within an hour: links and "already registered". Above that the answer
 * stays the same, and nothing is sent, so nobody can flood an address from our domain.
 */
export const ADDRESS_EMAILS_PER_HOUR = 3;
/** Email changes per login within an hour. Each one sends an email to an address that the login chooses. */
export const EMAIL_CHANGES_PER_LOGIN_HOUR = 5;
/** Sign-ups per IP within an hour. */
export const SIGN_UPS_PER_IP_HOUR = 20;
/**
 * Requests for a reset link, and for a new verification link, per IP within an hour. Each request costs a lookup and
 * maybe an email, so one address cannot try many emails.
 */
export const LINK_REQUESTS_PER_IP_HOUR = 20;

/** A session ends after this time without use. See "Values" in docs/milestones/README.md. */
export const SESSION_IDLE_HOURS = 12;
/** A session ends this long after sign-in, in any case. */
export const SESSION_MAX_DAYS = 30;
/** The time of last use is saved at most this often, so a busy page does not write on every request. */
export const LAST_SEEN_STEP_MINUTES = 5;
/**
 * Name of the cookie of a staff session, as `session` in docs/api/openapi.yaml. With the prefix __Host- the browser
 * takes it only with Secure, Path=/ and no Domain, so a company subdomain cannot set or replace it.
 */
export const SESSION_COOKIE = "__Host-session";

/** Paths of the REST sign-in API. See the paths under /auth in docs/api/openapi.yaml. */
export const AUTH_PATHS = {
  signUp: "/auth/sign-up",
  signIn: "/auth/sign-in",
  signOut: "/auth/sign-out",
  verifyEmail: "/auth/verify-email",
  resendVerification: "/auth/verify-email/resend",
  forgotPassword: "/auth/password/forgot",
  resetPassword: "/auth/password/reset",
} as const;

/** The answer of a successful sign-in step, as SignIn in openapi.yaml. */
export type SignInStatus = "signed_in" | "mfa_required" | "mfa_setup_required" | "email_unverified";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Longest email, as RFC 5321 allows. */
const EMAIL_MAX_LENGTH = 254;

/** An email as stored: trimmed and in lower case. */
export const normalEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** The reason an email cannot be used, or null. */
export function emailProblem(email: string): string | null {
  if (!email) return "required";
  return email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email) ? "invalid" : null;
}
