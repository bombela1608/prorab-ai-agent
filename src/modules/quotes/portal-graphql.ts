import { portalCompany } from "@/modules/branding";
import { clientIp } from "@/platform/auth/request";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { openLink } from "@/platform/links";
import { findCompany, withTenant } from "@/platform/tenancy";
import { AppError } from "@/platform/errors";
import { ENDED_REFUSALS } from "./commands";
import { acceptQuoteByLink, declineQuoteByLink, linkContext, portalQuote, viewQuote } from "./portal";

// Resolvers of the public operations of docs/api/graphql/portal.graphql that PILOT-B4 builds: `company`,
// `quoteByToken`, `quoteAcceptByToken` and `quoteDeclineByToken`. The company comes only from the hostname.

type Args = Record<string, unknown>;

/** The answer to a link that does not open: the same for a wrong token, another company and an unknown quote. */
const NO_LINK: UserError = { code: "NOT_FOUND", message: "This link does not open a quote." };

const slugOf = (context: GraphQLContext) => companySlugOfHost(requestHost(context.request));

/** The quote that a token opens on this host, or null. `endedToo` for answers to a page opened before the end. */
async function quoteOfLink(context: GraphQLContext, token: string, endedToo = false) {
  const slug = slugOf(context);
  return slug ? openLink(slug, "q", token, new Date(), { endedToo }) : null;
}

const readQuote = (tenantId: string, requestId: string, quoteId: string, leadOn: boolean) => {
  const link = linkContext(tenantId, requestId);
  return withTenant(tenantId, (tx) => portalQuote(tx, link, quoteId, { leadOn }));
};

/**
 * The refusal of an answer to a link that has ended: only the reason, from the status of its quote. Nothing changes,
 * also for a quote whose end the timer has not stored yet (review of #564). Cost: one read of the status.
 */
async function endedLink(tenantId: string, quoteId: string): Promise<UserError> {
  const quote = await withTenant(tenantId, (tx) => tx.quote.findUnique({ where: { id: quoteId }, select: { status: true } }));
  const ended = ENDED_REFUSALS[quote?.status === "superseded" ? "superseded" : "expired"];
  return { code: "GUARD_FAILED", ...ended };
}

/**
 * Accept or decline through a link. A refused answer shows no quote, and an answer never leads to a newer revision:
 * only quoteByToken does, for a link that is still open (review of #564).
 */
async function answer(context: GraphQLContext, token: string, command: Command<unknown, { id: string }>, input: Args) {
  const link = await quoteOfLink(context, token, true);
  if (!link) return { quote: null, errors: [NO_LINK] };
  if (link.ended) return { quote: null, errors: [await endedLink(link.tenantId, link.recordId)] };
  const result = (await executeCommand(command, linkContext(link.tenantId, context.requestId), { id: link.recordId, ...input }, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
  if (!result.ok) return { quote: null, errors: result.errors };
  return { quote: await readQuote(link.tenantId, context.requestId, link.recordId, false), errors: [] };
}

export const portalQuoteResolvers = {
  /** The company of the host. An unknown or closed company answers NOT_FOUND, as on every other address. */
  async company(_parent: unknown, _args: Args, context: GraphQLContext) {
    const slug = slugOf(context);
    const company = slug ? await findCompany(slug) : null;
    if (!company || company.status !== "active") throw new AppError("NOT_FOUND", "No company here.");
    return portalCompany(linkContext(company.id, context.requestId));
  },

  /** The quote of a link, or null. The first opening of a sent quote is stored as `viewed`. */
  async quoteByToken(_parent: unknown, args: Args, context: GraphQLContext) {
    const link = await quoteOfLink(context, String(args.token));
    if (!link) return null;
    // A key of its own: opening is no change the page repeats, and viewQuote stores only the first opening.
    await executeCommand(viewQuote as Command<unknown, { id: string }>, linkContext(link.tenantId, context.requestId), { id: link.recordId }, { idempotencyKey: newId() });
    return readQuote(link.tenantId, context.requestId, link.recordId, true);
  },

  quoteAcceptByToken: (_parent: unknown, args: Args, context: GraphQLContext) =>
    answer(context, String(args.token), acceptQuoteByLink as Command<unknown, { id: string }>, { signedName: args.signedName, ip: clientIp(context.request) }),

  quoteDeclineByToken: (_parent: unknown, args: Args, context: GraphQLContext) =>
    answer(context, String(args.token), declineQuoteByLink as Command<unknown, { id: string }>, { reason: args.reason ?? null }),
};
