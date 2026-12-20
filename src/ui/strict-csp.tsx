"use client";

import { z } from "zod";

// Zod tries `new Function` once, to see whether it may compile its checks. The Content-Security-Policy of the pages
// refuses eval (src/platform/pages/security-headers.ts); Zod catches that, but the browser still reports a refusal.
// jitless skips the try. It runs when this module loads in the browser, before any form checks a value.
z.config({ jitless: true });

/** Renders nothing: it only loads the setting above into the browser bundle of every page. */
export function StrictCsp() {
  return null;
}
