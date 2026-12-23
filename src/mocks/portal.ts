import { addResolversToSchema } from "@graphql-tools/schema";
import type { GraphQLFieldResolver } from "graphql";
import { contactOf, CONTACT_SETTING } from "@/modules/company/contact";
import { SIGNED_NAME_MAX, DECLINE_REASON_MAX } from "@/modules/quotes/portal";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { portalSchema } from "@/platform/graphql/portal/schema";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { dateInZone } from "@/platform/time/zones";
import { storeOf } from "./api";
import { mockTenants } from "./auth";
import { mockBrandingOf } from "./branding";
import type { MockTenant } from "./fixtures";
import { quoteIdOfMockToken, mockQuoteToken } from "./quote-links";
import { settingsOf } from "./setup";
import type { MockRecord } from "./store";

// The mock of the portal schema for the quote page of a link (PILOT-F4.5): `company`, `quoteByToken`,
// `quoteAcceptByToken` and `quoteDeclineByToken`, as src/modules/quotes/portal-graphql.ts answers them. The company comes
// only from the host; the token is that of the mock (./quote-links.ts). Every other operation is not built, as on the server.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The statuses a link opens: every sent quote until the end of its last day, as targetOf in src/platform/links. */
const UNSENT = ["DRAFT", "PENDING_APPROVAL"];
/** The statuses that refuse an answer, with the reason the server gives (ENDED_REFUSALS in src/modules/quotes/commands.ts). */
const ENDED: Record<string, { reason: string; message: string }> = {
  SUPERSEDED: { reason: "quote_replaced", message: "A newer revision of the quote replaced it." },
  EXPIRED: { reason: "quote_expired", message: "The quote has ended." },
};
/** Line breaks and other control characters, which a signed name cannot have. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

const NO_LINK = { __typename: "UserError", code: "NOT_FOUND", reason: null, message: "This link does not open a quote.", field: null, details: null };
const userError = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

/** The company of the host of the request, or null for the application, the demo company and an unknown company. */
function tenantOfHost(context: GraphQLContext): MockTenant | null {
  const slug = companySlugOfHost(requestHost(context.request));
  return mockTenants().find((tenant) => tenant.slug === slug && tenant.status === "ACTIVE") ?? null;
}

/** The quote a token opens on this host, and whether its link has ended. Null for a token that opens nothing here. */
function linkOf(context: GraphQLContext, token: string): { tenant: MockTenant; quote: MockRecord; ended: boolean } | null {
  const tenant = tenantOfHost(context);
  const id = quoteIdOfMockToken(token);
  const quote = tenant && id ? storeOf(tenant.id).get("Quote", id) : null;
  if (!tenant || !quote || UNSENT.includes(String(quote.status))) return null;
  const ended = String(quote.validUntil) < dateInZone(new Date(), tenant.timeZone);
  return { tenant, quote, ended };
}

/** The token of the newest sent revision that replaced a quote, as replacedByToken of the server. */
function replacedByToken(tenant: MockTenant, quote: MockRecord): string | null {
  const store = storeOf(tenant.id);
  let newest: MockRecord | null = null;
  for (let current = quote; ; ) {
    const ref = current.supersededBy as { id: string } | null;
    const next = ref ? store.get("Quote", ref.id) : null;
    if (!next) break;
    if (!UNSENT.includes(String(next.status))) newest = next;
    current = next;
  }
  return newest && String(newest.validUntil) >= dateInZone(new Date(), tenant.timeZone) ? mockQuoteToken(newest.id) : null;
}

/** The quote as the portal schema shows it. `leadOn` gives a replaced quote the token of its newest revision. */
function portalQuote(tenant: MockTenant, quote: MockRecord, leadOn: boolean) {
  const lines = (quote.lines as Record<string, unknown>[]).map(({ description, quantity, unitPrice, total }) => ({ description, quantity, unitPrice, total }));
  return {
    ...quote,
    lines,
    pdfUrl: null,
    replacedByToken: leadOn && quote.status === "SUPERSEDED" ? replacedByToken(tenant, quote) : null,
  };
}

function answer(context: GraphQLContext, token: string, run: (quote: MockRecord) => ReturnType<typeof userError> | null) {
  const link = linkOf(context, token);
  if (!link) return { quote: null, errors: [NO_LINK] };
  const ended = link.ended ? ENDED.EXPIRED : ENDED[String(link.quote.status)];
  if (ended) return { quote: null, errors: [userError("GUARD_FAILED", ended.reason, ended.message)] };
  const refusal = run(link.quote);
  if (refusal) return { quote: null, errors: [refusal] };
  return { quote: portalQuote(link.tenant, link.quote, false), errors: [] };
}

const changed = (quote: MockRecord, fields: Record<string, unknown>) => {
  const now = new Date().toISOString();
  Object.assign(quote, { ...fields, updatedAt: now, version: Number(quote.version) + 1 });
  return now;
};

const resolvers: { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } = {
  Query: {
    company: (_parent, _args, context) => {
      const tenant = tenantOfHost(context);
      if (!tenant) throw new AppError("NOT_FOUND", "No company here.");
      const store = storeOf(tenant.id);
      const branding = mockBrandingOf(store, tenant.legalName);
      const stored = settingsOf(store).get(CONTACT_SETTING);
      const phone = contactOf(stored ?? tenant.contact).phone || null;
      return { displayName: branding.displayName, logoUrl: (branding.logo?.downloadUrl as string | null | undefined) ?? null, primaryColor: branding.primaryColor, phone, locale: tenant.locale, timeZone: tenant.timeZone };
    },
    quoteByToken: (_parent, args, context) => {
      const link = linkOf(context, String(args.token));
      if (!link || link.ended) return null;
      // The first opening of a sent quote is stored, as on the server.
      if (link.quote.status === "SENT" && !link.quote.viewedAt) changed(link.quote, { viewedAt: new Date().toISOString() });
      return portalQuote(link.tenant, link.quote, true);
    },
  },
  Mutation: {
    quoteAcceptByToken: (_parent, args, context) =>
      answer(context, String(args.token), (quote) => {
        const name = String(args.signedName).trim();
        if (!name) return userError("VALIDATION", "required", "Write your name to accept.", ["signedName"]);
        if (name.length > SIGNED_NAME_MAX) return userError("VALIDATION", "too_long", `The name has more than ${SIGNED_NAME_MAX} characters.`, ["signedName"]);
        if (CONTROL_CHARACTERS.test(name)) return userError("VALIDATION", "control_characters", "The name cannot have line breaks or other control characters.", ["signedName"]);
        // Accepted already: the same answer again, so a second click changes nothing.
        if (quote.status === "ACCEPTED") return null;
        if (quote.status !== "SENT") return userError("INVALID_TRANSITION", null, "This quote can no longer be accepted.");
        const now = new Date().toISOString();
        changed(quote, { status: "ACCEPTED", acceptedName: name, acceptedAt: now });
        return null;
      }),
    quoteDeclineByToken: (_parent, args, context) =>
      answer(context, String(args.token), (quote) => {
        const reason = typeof args.reason === "string" ? args.reason.trim() || null : null;
        if (reason && reason.length > DECLINE_REASON_MAX) return userError("VALIDATION", "too_long", `The reason has more than ${DECLINE_REASON_MAX} characters.`, ["reason"]);
        if (quote.status !== "SENT") return userError("INVALID_TRANSITION", null, "This quote can no longer be declined.");
        changed(quote, { status: "DECLINED", declineReason: reason });
        return null;
      }),
  },
};

/** The portal schema with the mock of the quote of a link. Only the dev server with MOCK_API=1 uses it. */
export const mockPortalSchema = addResolversToSchema({ schema: portalSchema, resolvers, updateResolversInPlace: false });
