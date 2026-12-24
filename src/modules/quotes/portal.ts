import { isIP } from "node:net";
import { z } from "zod";
import { moneyOf } from "@/modules/catalog";
import { fileStore } from "@/platform/files";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Prisma } from "@/generated/prisma/client";
import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { quoteLinkEnds, signLink } from "@/platform/links";
import { QUOTE, transition } from "@/platform/transitions";
import { ENDED_REFUSALS } from "./commands";
import { lockLeadOfQuote } from "./workflow";

// The quote of a link on the portal of a company (PILOT-B4): open it, accept it with a name, or decline it, without
// signing in. The link names the quote; these commands run for its company as a customer without a session.

/** The access value of the operations of a link: no sign-in, as `public` in docs/api/permissions.md. */
export const LINK_ACCESS = "public";
/** Longest signed name. See "Texts" in docs/milestones/README.md#values. */
export const SIGNED_NAME_MAX = 200;
/** Longest reason of a decline. */
export const DECLINE_REASON_MAX = 2000;
/**
 * Line breaks and other control characters, C1 included, and format characters, such as bidi overrides and zero-width
 * spaces: a signed name is one line, printed on the order as the customer sees it (review of #564, #567).
 */
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** A name has at least one letter or digit, so marks or spaces alone do not sign. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** The states of a newest revision that a replaced link leads on to: a sent offer, or the accepted one. */
const LEADS_ON = new Set(["sent", "accepted"]);

/** Who acts through a link: a customer without a session, never named in history but by the signed name. */
export function linkContext(tenantId: string, requestId: string, now: Date = new Date()): RequestContext {
  return { tenantId, actor: { type: "customer", id: null }, requestId, now, can: (permission) => permission === LINK_ACCESS };
}

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });

/** The quote of a link, locked in the fixed order: its lead first, then the quote (lockLeadOfQuote). */
async function lockedQuote(scope: CommandScope, quoteId: string) {
  await lockLeadOfQuote(scope, quoteId);
  await scope.tx.$executeRaw`select 1 from quote where id = ${quoteId}::uuid for update`;
  return scope.tx.quote.findUnique({ where: { id: quoteId }, select: { id: true, status: true, viewedAt: true } });
}

/** Refuses a quote that was replaced or has ended, as GUARD_FAILED with quote_replaced or quote_expired. */
function endedRefusal(status: string) {
  const ended = ENDED_REFUSALS[status];
  return ended ? { code: "GUARD_FAILED" as const, ...ended } : null;
}

/**
 * Stores the first opening of a sent quote as `viewed`. Later openings and quotes in other statuses change nothing.
 * Cost: two locked reads, and one transition the first time.
 */
export const viewQuote = defineCommand({
  name: "quote.view",
  permission: LINK_ACCESS,
  input: z.object({ id: z.uuid() }),
  async run(scope, { id }) {
    const quote = await lockedQuote(scope, id);
    if (quote?.status === "sent" && quote.viewedAt === null) {
      const result = await transition(scope, { workflow: QUOTE, id }, "viewed");
      if (!result.ok) return refusedWith({ id }, ...result.errors);
    }
    return ok({ id });
  },
});

/**
 * Accepts a quote of a link with the name the customer signs, and stores the time and address of the request. A quote
 * accepted already answers as accepted, so a second click makes no second order. Cost: two locked reads and the
 * transition, which makes the order.
 */
export const acceptQuoteByLink = defineCommand({
  name: "quote.accept_by_link",
  permission: LINK_ACCESS,
  input: z.object({ id: z.uuid(), signedName: z.string(), ip: z.string().nullish() }),
  async run(scope, { id, signedName, ip }) {
    const name = signedName.trim();
    if (!name) return refused(invalid(["signedName"], "Write your name to accept.", "required"));
    if (name.length > SIGNED_NAME_MAX) return refused(invalid(["signedName"], `The name has more than ${SIGNED_NAME_MAX} characters.`, "too_long"));
    if (CONTROL_CHARACTERS.test(name)) return refused(invalid(["signedName"], "The name cannot have line breaks or other control characters.", "control_characters"));
    if (!LETTER_OR_DIGIT.test(name)) return refused(invalid(["signedName"], "Write your name with letters.", "no_letters"));
    const quote = await lockedQuote(scope, id);
    if (!quote) return refused({ code: "NOT_FOUND", message: "No quote has this link." });
    if (quote.status === "accepted") return ok({ id });
    const ended = endedRefusal(quote.status);
    if (ended) return refusedWith({ id }, ended);
    // The address is stored as `inet`; a value that is not one, such as from a wrong proxy header, is left out.
    const address = ip && isIP(ip) ? ip : null;
    const result = await transition(scope, { workflow: QUOTE, id }, "accepted", { values: { signedName: name, ip: address } });
    if (!result.ok) return refusedWith({ id }, ...result.errors);
    return ok({ id });
  },
});

/** Declines a quote of a link, with a reason if the customer gives one. Cost: two locked reads and the transition. */
export const declineQuoteByLink = defineCommand({
  name: "quote.decline_by_link",
  permission: LINK_ACCESS,
  input: z.object({ id: z.uuid(), reason: z.string().nullish() }),
  async run(scope, { id, reason }) {
    const text = reason?.trim() || null;
    if (text && text.length > DECLINE_REASON_MAX) return refused(invalid(["reason"], `The reason has more than ${DECLINE_REASON_MAX} characters.`, "too_long"));
    const quote = await lockedQuote(scope, id);
    if (!quote) return refused({ code: "NOT_FOUND", message: "No quote has this link." });
    const ended = endedRefusal(quote.status);
    if (ended) return refusedWith({ id }, ended);
    const result = await transition(scope, { workflow: QUOTE, id }, "declined", { values: { reason: text } });
    if (!result.ok) return refusedWith({ id }, ...result.errors);
    return ok({ id });
  },
});

/**
 * The token of the newest sent revision that replaced a quote, or null while none is sent. The old link leads there
 * (PILOT-B4, decided), but only while that revision is sent or accepted (#567). Cost: one recursive read, one step per
 * revision after this one; quote_tenant_id_supersedes_id_fkey has no index, so each step scans the quotes of the company.
 */
async function replacedByToken(tx: Transaction, tenantId: string, quoteId: string, now: Date): Promise<string | null> {
  // One read walks the revisions that follow the quote and keeps the newest one that was sent (review of #564, #567).
  const rows = await tx.$queryRaw<{ id: string; status: string; link_version: number; valid_until: Date; time_zone: string }[]>`
    with recursive revisions as (
      select q.id, q.status, q.sent_at, q.link_version, q.valid_until, q.location_id, 1 as depth
      from quote q where q.tenant_id = ${tenantId}::uuid and q.supersedes_id = ${quoteId}::uuid
      union all
      select q.id, q.status, q.sent_at, q.link_version, q.valid_until, q.location_id, r.depth + 1
      from quote q join revisions r on q.supersedes_id = r.id
      where q.tenant_id = ${tenantId}::uuid
    )
    select r.id, r.status, r.link_version, r.valid_until, l.time_zone
    from revisions r join location l on l.tenant_id = ${tenantId}::uuid and l.id = r.location_id
    where r.sent_at is not null
    order by r.depth desc
    limit 1`;
  const newest = rows[0];
  // A newest revision that was withdrawn, declined, expired or replaced in turn is no offer to lead on to.
  if (!newest || !LEADS_ON.has(newest.status)) return null;
  const expiresAt = quoteLinkEnds(newest.valid_until, newest.time_zone);
  if (expiresAt.getTime() <= now.getTime()) return null;
  return signLink({ tenantId, kind: "q", recordId: newest.id, linkVersion: newest.link_version, expiresAt });
}

/**
 * The quote of a link as the portal schema shows it. `leadOn` gives a replaced quote the token of its newest revision:
 * only for the opening of a link that is still open (review of #564). The document is a download link of the PDF that
 * sending made (PILOT-B4.7), or null before it is made. Cost: one read with the lines and the PDF, one signed link of the
 * file store, and for a replaced quote the reads of replacedByToken.
 */
export async function portalQuote(tx: Transaction, context: RequestContext, quoteId: string, { leadOn }: { leadOn: boolean }): Promise<Record<string, unknown> | null> {
  const row = await tx.quote.findUnique({ where: { id: quoteId }, include: { lines: { orderBy: { position: "asc" } }, pdfFile: true } });
  if (!row) return null;
  const pdfUrl = row.pdfFile ? (await fileStore().downloadLink({ key: row.pdfFile.storageKey, fileName: row.pdfFile.name, now: context.now })).url : null;
  return portalQuoteOf(row, leadOn && row.status === "superseded" ? await replacedByToken(tx, context.tenantId, row.id, context.now) : null, pdfUrl);
}

/**
 * A quote read with its lines in the shape of the portal schema, as `portalQuote` and the list of a signed-in customer give
 * it. `pdfUrl` is the download link of its PDF; the list leaves it out, and the page of the quote has it.
 */
export function portalQuoteOf(row: Prisma.QuoteGetPayload<{ include: { lines: true } }>, replacedBy: string | null = null, pdfUrl: string | null = null): Record<string, unknown> {
  const money = (amount: bigint) => moneyOf(amount, row.currency);
  return {
    __typename: "Quote",
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    number: row.number,
    status: row.status.toUpperCase(),
    // A line total is after its discount, so the lines add up to the subtotal.
    lines: row.lines.map((line) => ({ description: line.description, quantity: line.quantity.toString(), unitPrice: money(line.unitPrice), total: money(line.total) })),
    subtotal: money(row.subtotal),
    tax: money(row.taxTotal),
    total: money(row.total),
    validUntil: row.validUntil.toISOString().slice(0, 10),
    message: row.message,
    pdfUrl,
    acceptedName: row.acceptedName,
    acceptedAt: row.acceptedAt,
    replacedByToken: replacedBy,
  };
}
