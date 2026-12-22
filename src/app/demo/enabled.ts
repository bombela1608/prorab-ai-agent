import { mockEnabled } from "@/mocks/api";
import { MOCK_DEMO_OFF_HEADER } from "@/mocks/auth";

/** The value of DEMO_ENABLED that switches the demo on (PILOT-B11). */
const ON = "true";

/**
 * True while the demo is switched on. The server reads DEMO_ENABLED; the mock is on unless the request carries
 * MOCK_DEMO_OFF_HEADER, so a test can see the page of a demo that is switched off.
 * TODO: read DEMO_ENABLED through config() once PILOT-B11.3 adds it there, because settings are read in one place.
 */
export function demoEnabled(requestHeaders: Headers, env: Record<string, string | undefined> = process.env): boolean {
  if (mockEnabled()) return requestHeaders.get(MOCK_DEMO_OFF_HEADER) === null;
  return env.DEMO_ENABLED === ON;
}
