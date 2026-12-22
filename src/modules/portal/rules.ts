// Rules of the sign-in of customers to the portal of a company (PILOT-B7). See "Decided" in
// docs/milestones/pilot/backend.md#pilot-b7-customer-access.

/**
 * Name of the cookie of a customer's session. Not the cookie of staff (`__Host-session`), so the staff pages and the
 * worker never read it. The prefix __Host- binds it to the hostname of the company that set it.
 */
export const PORTAL_SESSION_COOKIE = "__Host-portal-session";
/**
 * Name of the cookie that marks the browser that asked for a code. The code works only together with it, so a code read
 * over somebody's shoulder does not sign in on another device. The link works without it.
 */
export const PORTAL_BROWSER_COOKIE = "__Host-portal-browser";

/** How long a link and its code work. */
export const SIGN_IN_LINK_MINUTES = 15;
/** Wrong codes for one email before the code is refused, also when the next one is right. */
export const SIGN_IN_CODE_ATTEMPTS = 5;
/** Confirmations of a link or code from one IP in a minute, as the public operations of the portal (review of #662). */
export const CONFIRMS_PER_IP_MINUTE = 60;
/** Digits of the code in the email. */
export const SIGN_IN_CODE_DIGITS = 6;

/** A session ends this long after sign-in, in any case. */
export const PORTAL_SESSION_MAX_DAYS = 90;
/** A session ends after this time without use. */
export const PORTAL_SESSION_IDLE_DAYS = 30;
/** How long the cookie that marks the browser lives: as long as a link works. */
export const BROWSER_COOKIE_MINUTES = SIGN_IN_LINK_MINUTES;

/** The access value of the operations of a signed-in customer, as `customer` in docs/api/permissions.md. */
export const CUSTOMER_ACCESS = "customer";

/** Longest version of the terms that the page sends. Versions are short, such as `2026-12-01`. */
export const TERMS_VERSION_MAX = 50;
/** Longest name of a new customer, as the name of a customer in the office. */
export const DISPLAY_NAME_MAX = 200;

/** The REST paths of the sign-in of customers, as in docs/api/openapi.yaml. They answer only on the host of a company. */
export const PORTAL_AUTH_PATHS = {
  magicLink: "/auth/magic-link",
  confirm: "/auth/magic-link/confirm",
  signOut: "/auth/sign-out",
} as const;

/**
 * The page of the portal that a link of the email opens, with the token in the fragment. Opening it alone does not sign
 * in: the page posts the token (PILOT-F6 builds it).
 */
export { SIGN_IN_PAGE } from "@/platform/links/paths";
