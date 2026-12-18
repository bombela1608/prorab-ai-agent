// The content security policy of our pages (MVP-I5): pages run only our own scripts. Each page request gets a new
// nonce; Next.js puts it on its scripts while it renders the page, so every page is rendered on request.

export const CSP_HEADER = "Content-Security-Policy";
/** Random bytes of a nonce. 128 bits cannot be guessed. */
const NONCE_BYTES = 16;

export interface CspSettings {
  nonce: string;
  /** The dev server needs eval for React's error stacks; a production build does not. */
  development: boolean;
  /** Origin of the upload and download links of the file store, if it is not our own. */
  filesOrigin: string | null;
  /** Online, requests to http addresses are turned into https. Not on http://localhost, where nothing has https. */
  https: boolean;
}

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  return btoa(String.fromCharCode(...bytes));
}

/** The policy as one header value. */
export function contentSecurityPolicy({ nonce, development, filesOrigin, https }: CspSettings): string {
  const files = filesOrigin ? ` ${filesOrigin}` : "";
  const directives = [
    "default-src 'self'",
    // strict-dynamic: scripts that a script with the nonce loads may run too; addresses in the list are then ignored.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // Components place things with style attributes, which a nonce cannot cover. Styles cannot run code.
    "style-src 'self' 'unsafe-inline'",
    // Photos come from the links of the file store; previews of chosen photos are blob addresses.
    `img-src 'self' blob: data:${files}`,
    // Uploads go to the file store; live updates and GraphQL stay on our address.
    `connect-src 'self'${files}`,
    "font-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}
