// The addresses of the portal pages of a signed-in customer on the host of their company (PILOT-F6), as the customer
// sees them. src/proxy.ts sends each of them to its page under src/app/portal. No server code, so pages, forms and
// stories share them.

/** The sign-in page. A link of the sign-in email opens it with the token in the fragment (PILOT-B7, decided). */
export const PORTAL_SIGN_IN_PATH = "/sign-in";
export const PORTAL_HOME_PATH = "/";
export const ORDERS_PATH = "/orders";
export const QUOTES_PATH = "/quotes";
export const INVOICES_PATH = "/invoices";
export const PROFILE_PATH = "/profile";

export const orderPath = (id: string) => `${ORDERS_PATH}/${encodeURIComponent(id)}`;
export const quoteDetailPath = (id: string) => `${QUOTES_PATH}/${encodeURIComponent(id)}`;
export const invoicePath = (id: string) => `${INVOICES_PATH}/${encodeURIComponent(id)}`;

/** The forms of the profile page: plain HTML forms that lead back to it, so saving works without JavaScript. */
export const PROFILE_SAVE_PATH = `${PROFILE_PATH}/save`;
export const ADDRESS_SAVE_PATH = `${PROFILE_PATH}/address`;

/** The REST paths of the sign-in of a customer (PILOT-B7), as in docs/api/openapi.yaml. */
export const SIGN_IN_REQUEST_PATH = "/auth/magic-link";
export const SIGN_IN_CONFIRM_PATH = "/auth/magic-link/confirm";
export const SIGN_OUT_PATH = "/auth/sign-out";
