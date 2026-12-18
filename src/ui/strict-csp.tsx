"use client";

import { z } from "zod";

// Zod tries `new Function` once to see whether it may compile its checks. The content security policy refuses it
// (src/platform/pages/csp.ts); Zod catches that, but the browser still reports a violation. jitless skips the try.
z.config({ jitless: true });

/** Loads the settings above in every page. Renders nothing. */
export function StrictCsp() {
  return null;
}
