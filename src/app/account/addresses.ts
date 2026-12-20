// Addresses of the account pages of MVP-F2. Without imports, so that next.config.ts can read them too.

export const ACCOUNT_PATHS = {
  signIn: "/account/sign-in",
  signUp: "/account/sign-up",
  checkEmail: "/account/check-email",
  verify: "/account/verify",
  reset: "/account/reset",
  forgot: "/account/forgot",
  companies: "/account/companies",
  newCompany: "/account/companies/new",
  me: "/account/me",
} as const;
