/**
 * Security headers of every answer. next.config.ts writes the fixed ones at build time. The pages of a company get their
 * Content-Security-Policy from src/proxy.ts at run time, because it names the file store, whose address is a setting of
 * the place where the image runs, not of the build (#59).
 */

/** HSTS lifetime: 2 years, the value that browsers ask for before they add a site to their preload lists. */
export const HSTS_MAX_AGE_SECONDS = 2 * 365 * 24 * 60 * 60;

export interface SecurityHeaderOptions {
  /** Origin of the file store. Pages upload to it and show pictures from it with signed links. */
  fileStoreOrigin?: string;
  /** `next dev` needs eval for its error overlay and fast refresh. A production build does not. */
  development: boolean;
}

/** Returns the Content-Security-Policy of the pages. */
export function contentSecurityPolicy({ fileStoreOrigin, development }: SecurityHeaderOptions): string {
  const fileStore = fileStoreOrigin ? [fileStoreOrigin] : [];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // TODO: replace 'unsafe-inline' with a nonce from the proxy, because inline scripts are the way of an injected script.
    // Next.js writes inline scripts into every page; without a nonce, it documents 'unsafe-inline' as needed.
    "script-src": ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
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
