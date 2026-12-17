import { safeReturnTo } from "@/platform/pages/return-to";

// Addresses of the account pages of MVP-F2. See docs/milestones/mvp/frontend.md#mvp-f2-sign-up-and-sign-in.

export const ACCOUNT_PATHS = {
  signIn: "/account/sign-in",
  signUp: "/account/sign-up",
  checkEmail: "/account/check-email",
  forgot: "/account/forgot",
  companies: "/account/companies",
  newCompany: "/account/companies/new",
  me: "/account/me",
} as const;

/** Query value of /account/companies after sign-in: no company leads to the company form, one company opens it. */
export const START_PARAM = "start";

/** Where sign-in leads when it was not opened by another page. */
export const AFTER_SIGN_IN = `${ACCOUNT_PATHS.companies}?${START_PARAM}=1`;

/** The page to come back to from `?next=`, or AFTER_SIGN_IN. */
export function nextOf(value: string | string[] | undefined): string {
  return safeReturnTo(typeof value === "string" ? value : null) ?? AFTER_SIGN_IN;
}

/** Adds `?next=` to a page of the sign-in flow when it differs from AFTER_SIGN_IN. */
export function withNext(path: string, next: string): string {
  return next === AFTER_SIGN_IN ? path : `${path}?next=${encodeURIComponent(next)}`;
}
