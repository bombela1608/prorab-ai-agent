import { config } from "@/platform/config";
import { mockEnabled } from "@/mocks/api";
import { MOCK_DEMO_OFF_HEADER } from "@/mocks/auth";

/**
 * True while the demo is switched on. The server reads DEMO_ENABLED; the mock is on unless the request carries
 * MOCK_DEMO_OFF_HEADER, so a test can see the page of a demo that is switched off.
 */
export function demoEnabled(requestHeaders: Headers, settings: () => { DEMO_ENABLED: boolean } = config): boolean {
  if (mockEnabled()) return requestHeaders.get(MOCK_DEMO_OFF_HEADER) === null;
  return settings().DEMO_ENABLED;
}
