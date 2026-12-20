"use client";

import { z } from "zod";

// Zod tries `new Function` once to see whether it may compile its checks. The Content-Security-Policy of the pages
// refuses it (src/platform/pages/security-headers.ts); Zod catches that, but the browser still reports a violation.
// jitless skips the try.
z.config({ jitless: true });

/** Loads the setting above in every page. Renders nothing. */
export function StrictCsp() {
  return null;
}
