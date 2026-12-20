/**
 * Security headers of every answer. next.config.ts writes the fixed ones at build time. Every page gets its
 * Content-Security-Policy from src/proxy.ts at run time: it holds a new nonce for each request, and the pages of a company
 * name the file store, whose address is a setting of the place where the image runs, not of the build (#59).
 */

/** HSTS lifetime: 2 years, the value that browsers ask for before they add a site to their preload lists. */
export const HSTS_MAX_AGE_SECONDS = 2 * 365 * 24 * 60 * 60;

export interface SecurityHeaderOptions {
  /** The nonce of this request. Next.js reads it from the policy of the request and puts it on the scripts of the page. */
  nonce: string;
  /** Origin of the file store. Pages upload to it and show pictures from it with signed links. */
  fileStoreOrigin?: string;
  /** `next dev` needs eval for its error overlay and fast refresh. A production build does not. */
  development: boolean;
}

/** Returns the Content-Security-Policy of the pages. */
export function contentSecurityPolicy({ nonce, fileStoreOrigin, development }: SecurityHeaderOptions): string {
  const fileStore = fileStoreOrigin ? [fileStoreOrigin] : [];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // Only scripts with the nonce of this request run, and the scripts they load ('strict-dynamic'). An injected script
    // or inline handler has no nonce (C-13 of the security review). 'self' is ignored by browsers that know 'strict-dynamic'.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(development ? ["'unsafe-eval'"] : [])],
    // 'strict-dynamic' also drops 'self' for workers, which use script-src without their own rule: the service worker of
    // the specialist's pages (MVP-F8).
    "worker-src": ["'self'"],
    // React and Next.js write style attributes and inline style tags.
    "style-src": ["'self'", "'unsafe-inline'"],
    // The mock API sends its pictures as data: links.
    "img-src": ["'self'", "data:", ...fileStore],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...fileStore],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

export const CSP_HEADER = "Content-Security-Policy";

/** Random bytes of a nonce: 128 bits cannot be guessed. */
const NONCE_BYTES = 16;

/** A new nonce, in base64. One for each request of a page. */
export function newNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(NONCE_BYTES))).toString("base64");
}

/** Returns the security headers of every path but the chat page, without the Content-Security-Policy. */
export function securityHeaders(): { key: string; value: string }[] {
  return [
    { key: "Strict-Transport-Security", value: `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains` },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
