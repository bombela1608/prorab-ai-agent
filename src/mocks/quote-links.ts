import { platformUrl } from "@/platform/hosts";

// The links of quotes in the mock (PILOT-F4.5). The server signs a token for each sent quote (src/platform/links); the
// mock has no keys, so its token is the id of the quote after a prefix, and only the mock portal opens it.

/** The start of every token of the mock, so a token of the server never opens a mock quote. Its dot makes it two parts, as a token of the server. */
const MOCK_TOKEN_PREFIX = "mock.";

/** The statuses whose quote was sent, so it has a link. A draft and a quote that waits for approval have none. */
const UNSENT = ["DRAFT", "PENDING_APPROVAL"];

export const mockQuoteToken = (quoteId: string) => `${MOCK_TOKEN_PREFIX}${quoteId}`;

/** The id of the quote of a mock token, or null for any other token. */
export const quoteIdOfMockToken = (token: string) => (token.startsWith(MOCK_TOKEN_PREFIX) ? token.slice(MOCK_TOKEN_PREFIX.length) : null);

/**
 * The link of a quote as `publicUrl` gives it: `{slug}.<platform>/q/<token>` once it is sent, else null. The demo company
 * has no portal (PILOT-B11), so its quotes have no link either.
 */
export function mockQuoteLink(slug: string, quote: { id: string; status?: unknown }, demo: boolean): string | null {
  if (demo || UNSENT.includes(String(quote.status))) return null;
  const url = platformUrl();
  url.hostname = `${slug}.${url.hostname}`;
  url.pathname = `/q/${mockQuoteToken(quote.id)}`;
  return url.toString();
}
