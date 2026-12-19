// Global setup of playwright.config.ts (#44). A dev server compiles each page on its first request. The first tests
// open these pages while the real server and its worker still start, and a cold page then took longer than the test.
// So each page is asked for once before the tests. A failure here is not a test failure: the tests report it.

const MOCK_URL = "http://localhost:3000";
/** The pages that the first tests open: sign-up, mailbox, company creation and sign-in. */
const PAGES = ["/account/sign-up", "/mock/mailbox", "/account/check-email", "/account/companies/new", "/account/sign-in", "/t/alpha"];
/** Compiling one page on a busy CI runner takes up to this long. */
const PAGE_COMPILE_MS = 120_000;

export default async function warmUp() {
  for (const path of PAGES) {
    try {
      await fetch(`${MOCK_URL}${path}`, { signal: AbortSignal.timeout(PAGE_COMPILE_MS) });
    } catch {
      // The test of this page reports what is wrong.
    }
  }
}
