/**
 * Security headers of every answer. next.config.ts writes the fixed ones at build time. Every page gets its
 * Content-Security-Policy from src/proxy.ts at run time: it carries a new nonce for each request, and it names the file
 * store, whose address is a setting of the place where the image runs, not of the build (#59, #50).
 */

/** HSTS lifetime: 2 years, the value that browsers ask for before they add a site to their preload lists. */
export const HSTS_MAX_AGE_SECONDS = 2 * 365 * 24 * 60 * 60;

export interface SecurityHeaderOptions {
  /** Origin of the file store. Pages upload to it and show pictures from it with signed links. */
  fileStoreOrigin?: string;
  /** `next dev` needs eval for its error overlay and fast refresh. A production build does not. */
  development: boolean;
  /** The nonce of this answer. Next.js puts it on the scripts of the page; no other script runs. */
  nonce: string;
}

/** Returns the Content-Security-Policy of the pages. */
export function contentSecurityPolicy({ fileStoreOrigin, development, nonce }: SecurityHeaderOptions): string {
  const fileStore = fileStoreOrigin ? [fileStoreOrigin] : [];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // Only the scripts with the nonce of this answer, and those that they load ('strict-dynamic'). An injected inline
    // script or handler has no nonce, so it does not run. 'self' counts only for browsers without 'strict-dynamic'.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(development ? ["'unsafe-eval'"] : [])],
    // Workers fall back to script-src, where 'strict-dynamic' makes browsers ignore 'self'. Without this line the
    // service worker of the work pages (public/work-sw.js, MVP-F8) could not be registered.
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

/** Returns the security headers of every path but the chat page, without the Content-Security-Policy. */
export function securityHeaders(): { key: string; value: string }[] {
  return [
    { key: "Strict-Transport-Security", value: `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains` },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
