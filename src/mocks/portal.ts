import type { GraphQLFieldResolver } from "graphql";
import { CONTROL_CHARACTERS, PRIMARY_COLOR_KEY } from "@/modules/branding/rules";
import { ENDED_REFUSALS } from "@/modules/quotes/commands";
import { SIGNED_NAME_MAX, DECLINE_REASON_MAX } from "@/modules/quotes/portal";
import type { GraphQLContext } from "@/platform/graphql/context";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { AppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { savedBrandingOf } from "./branding";
import type { MockTenant } from "./fixtures";
import type { Store } from "./store";

// The mock of the public portal operations (PILOT-F4, #424): `company`, `quoteByToken`, `quoteAcceptByToken` and
// `quoteDeclineByToken` on the host `{slug}.<platform>` of a mock company. Alpha has one quote in each state, each
// behind a fixed token (MOCK_QUOTE_TOKENS). The rules are those that the page shows: a name is needed to accept, and a
// quote that has ended or was replaced refuses an answer.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The tokens of the example quotes of alpha, by what they show. */
export const MOCK_QUOTE_TOKENS = {
  open: "open.alpha",
  accepted: "accepted.alpha",
  declined: "declined.alpha",
  expired: "expired.alpha",
  replaced: "replaced.alpha",
  replacement: "replacement.alpha",
  withdrawn: "withdrawn.alpha",
} as const;

/**
 * A token of alpha that starts with this opens a new open quote the first time, so each e2e test answers its own quote:
 * `fresh-<anything>.alpha`.
 */
export const MOCK_FRESH_QUOTE_PREFIX = "fresh-";
/** The number of the fresh quotes. */
const FRESH_NUMBER = "Q-210";
/** The example phone of alpha's portal. */
const ALPHA_PHONE = "+12065550142";
/** The last day of the open quotes, as a date of the mock. */
const OPEN_UNTIL = "2027-01-15";
const ENDED_ON = "2026-12-01";
/** A tiny PDF for the download link of a quote: the mock has no worker that makes one. */
const PDF_URL = "data:application/pdf;base64,JVBERi0xLjcKJSVFT0YK";
/** The time of the example answers. */
const ANSWERED_AT = "2026-12-14T18:30:00.000Z";

interface MockQuote {
  id: string;
  number: string;
  status: string;
  validUntil: string;
  message: string | null;
  acceptedName: string | null;
  acceptedAt: string | null;
  declineReason: string | null;
  replacedByToken: string | null;
}

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

/** The lines of every example quote: 2 visits less a discount, a part, and 10 % tax. */
function linesAndTotals() {
  const lines = [
    { description: "Drain cleaning, 2 visits", quantity: "2", unitPrice: usd(12_000), total: usd(22_000) },
    { description: "Grease trap", quantity: "1", unitPrice: usd(29_000), total: usd(29_000) },
  ];
  return { lines, subtotal: usd(51_000), tax: usd(5_100), total: usd(56_100) };
}

function quote(id: string, number: string, status: string, fields: Partial<MockQuote> = {}): MockQuote {
  return { id, number, status, validUntil: OPEN_UNTIL, message: "Thank you for asking. The price includes parts and labor.", acceptedName: null, acceptedAt: null, declineReason: null, replacedByToken: null, ...fields };
}

/** The example quotes of a company by token, kept with its other mock data so resetMock forgets them. */
function quotesOf(store: Store, alpha: boolean): Map<string, MockQuote> {
  return store.singleton("portal:quotes", () => {
    const quotes = new Map<string, MockQuote>();
    if (!alpha) return quotes;
    const t = MOCK_QUOTE_TOKENS;
    quotes.set(t.open, quote("01960000-0000-7000-8000-0000000c0001", "Q-201", "SENT"));
    quotes.set(t.accepted, quote("01960000-0000-7000-8000-0000000c0002", "Q-202", "ACCEPTED", { acceptedName: "Maria Perez", acceptedAt: ANSWERED_AT }));
    quotes.set(t.declined, quote("01960000-0000-7000-8000-0000000c0003", "Q-203", "DECLINED", { declineReason: "Too expensive for now." }));
    quotes.set(t.expired, quote("01960000-0000-7000-8000-0000000c0004", "Q-204", "EXPIRED", { validUntil: ENDED_ON }));
    quotes.set(t.replaced, quote("01960000-0000-7000-8000-0000000c0005", "Q-205", "SUPERSEDED", { replacedByToken: t.replacement }));
    quotes.set(t.replacement, quote("01960000-0000-7000-8000-0000000c0006", "Q-205-2", "SENT"));
    quotes.set(t.withdrawn, quote("01960000-0000-7000-8000-0000000c0007", "Q-206", "WITHDRAWN"));
    return quotes;
  }) as Map<string, MockQuote>;
}

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

export interface PortalDeps {
  storeOf: (tenantId: string) => Store;
  tenants: () => MockTenant[];
  alphaId: string;
}

export function portalResolvers({ storeOf, tenants, alphaId }: PortalDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  /** The mock company of the host of the request, as on the server: only from the hostname. */
  function tenantOf(context: GraphQLContext): MockTenant | null {
    const slug = companySlugOfHost(requestHost(context.request));
    return tenants().find((tenant) => tenant.slug === slug && tenant.status === "ACTIVE") ?? null;
  }

  function quoteOf(context: GraphQLContext, token: string): MockQuote | null {
    const tenant = tenantOf(context);
    if (!tenant) return null;
    const quotes = quotesOf(storeOf(tenant.id), tenant.id === alphaId);
    if (!quotes.has(token) && tenant.id === alphaId && token.startsWith(MOCK_FRESH_QUOTE_PREFIX)) quotes.set(token, quote(newId(), FRESH_NUMBER, "SENT"));
    return quotes.get(token) ?? null;
  }

  /** The quote as the portal schema shows it. Only the opening of a link leads to the newer revision. */
  const shown = (row: MockQuote, leadOn: boolean) => ({ __typename: "Quote", ...row, ...linesAndTotals(), createdAt: ANSWERED_AT, updatedAt: ANSWERED_AT, version: 1, pdfUrl: PDF_URL, replacedByToken: leadOn ? row.replacedByToken : null });

  /** An answer to the quote of a token: refused without a quote, or the quote after `change`. */
  function answer(context: GraphQLContext, token: string, check: () => ReturnType<typeof error> | null, change: (row: MockQuote) => void, done: string) {
    const row = quoteOf(context, token);
    if (!row) return { quote: null, errors: [error("NOT_FOUND", null, "This link does not open a quote.")] };
    const problem = check();
    if (problem) return { quote: null, errors: [problem] };
    if (row.status === done) return { quote: shown(row, false), errors: [] };
    const ended = ENDED_REFUSALS[row.status.toLowerCase()];
    if (ended) return { quote: null, errors: [error("GUARD_FAILED", ended.reason, ended.message)] };
    if (row.status !== "SENT") return { quote: null, errors: [error("INVALID_TRANSITION", null, "The quote has an answer already.")] };
    change(row);
    return { quote: shown(row, false), errors: [] };
  }

  return {
    Query: {
      company: (_parent, _args, context) => {
        const tenant = tenantOf(context);
        if (!tenant) throw new AppError("NOT_FOUND", "No company here.");
        const saved = savedBrandingOf(storeOf(tenant.id));
        return {
          displayName: saved?.displayName ?? tenant.legalName,
          logoUrl: null,
          primaryColor: saved?.colors[PRIMARY_COLOR_KEY] ?? null,
          phone: tenant.contact?.phone ?? (tenant.id === alphaId ? ALPHA_PHONE : null),
          locale: tenant.locale,
          timeZone: tenant.timeZone,
        };
      },
      quoteByToken: (_parent, args, context) => {
        const row = quoteOf(context, String(args.token));
        return row ? shown(row, true) : null;
      },
    },
    Mutation: {
      quoteAcceptByToken: (_parent, args, context) => {
        const name = String(args.signedName ?? "").trim();
        return answer(
          context,
          String(args.token),
          () => {
            if (!name) return error("VALIDATION", "required", "Write your name to accept.", ["signedName"]);
            if (name.length > SIGNED_NAME_MAX) return error("VALIDATION", "too_long", "The name is too long.", ["signedName"]);
            if (CONTROL_CHARACTERS.test(name)) return error("VALIDATION", "control_characters", "The name cannot have line breaks.", ["signedName"]);
            return null;
          },
          (row) => Object.assign(row, { status: "ACCEPTED", acceptedName: name, acceptedAt: new Date().toISOString() }),
          "ACCEPTED",
        );
      },
      quoteDeclineByToken: (_parent, args, context) => {
        const reason = typeof args.reason === "string" ? args.reason.trim() || null : null;
        return answer(
          context,
          String(args.token),
          () => (reason && reason.length > DECLINE_REASON_MAX ? error("VALIDATION", "too_long", "The reason is too long.", ["reason"]) : null),
          (row) => Object.assign(row, { status: "DECLINED", declineReason: reason }),
          "DECLINED",
        );
      },
    },
  };
}
