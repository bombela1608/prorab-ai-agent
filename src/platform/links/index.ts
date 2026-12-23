import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { platformUrl } from "@/platform/hosts";
import { isUuid } from "@/platform/ids";
import { findCompany, withTenant, type ScopeOptions } from "@/platform/tenancy";
import { DAY_MS } from "@/platform/time/units";
import { endOfDayInZone } from "@/platform/time/zones";
import { LINK_KINDS, type LinkKind } from "./paths";

// Signed links of quotes, invoices and visits for customers (PILOT-B4, decided): `{slug}.<platform>/<kind>/<token>`.
// The token signs key_id, tenant_id, kind, record_id, link_version and expires_at, and nothing else is stored. A link
// opens one record and gives no session. A wrong signature, another company, an unknown record, an older link_version
// and an ended link all answer "not found" in the same way: `openLink` returns null.

export { LINK_KINDS, LINK_REFERRER_POLICY, withoutLinkToken, type LinkKind } from "./paths";

/** An invoice link lasts 1 year from its issue (decided). */
export const INVOICE_LINK_DAYS = 365;
/** An invoice link also ends 90 days after the invoice is paid or voided (decided). */
export const INVOICE_LINK_AFTER_END_DAYS = 90;
/** The statuses of an invoice after which its link lasts INVOICE_LINK_AFTER_END_DAYS more. */
const INVOICE_ENDED = ["paid", "void"];

/** The end that an unsubscribe link signs: none, as a Date can hold (PILOT-B8, decided). */
export const UNSUBSCRIBE_LINK_END = new Date(8.64e15);

/** What a token signs. */
export interface LinkClaims {
  tenantId: string;
  kind: LinkKind;
  recordId: string;
  linkVersion: number;
  expiresAt: Date;
}

interface Key {
  id: string;
  secret: Buffer;
}

/** The keys of LINK_SIGNING_KEYS, the signing one first. Empty when the setting is missing. */
export function linkKeys(setting: string | undefined = config().LINK_SIGNING_KEYS): Key[] {
  if (!setting) return [];
  return setting.split(",").map((pair) => {
    const at = pair.indexOf(":");
    return { id: pair.slice(0, at), secret: Buffer.from(pair.slice(at + 1), "base64url") };
  });
}

const signature = (key: Key, text: string) => createHmac("sha256", key.secret).update(text).digest("base64url");

/** A token for the claims, signed with the newest key. Null when there is no key, so no link is shown. */
export function signLink(claims: LinkClaims, keys: Key[] = linkKeys()): string | null {
  const [key] = keys;
  if (!key) return null;
  const body = { k: key.id, t: claims.tenantId, n: claims.kind, r: claims.recordId, v: claims.linkVersion, e: claims.expiresAt.getTime() };
  const text = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${text}.${signature(key, text)}`;
}

/**
 * The claims of a token that one of the keys signed and that has not ended, or null. With `endedToo` an ended token is
 * read as well, for an answer to a page opened before the end (see openLink).
 */
export function readLink(token: string, now: Date, keys: Key[] = linkKeys(), endedToo = false): LinkClaims | null {
  const [text, given, extra] = token.split(".");
  if (!text || !given || extra !== undefined) return null;
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { k, t, n, r, v, e } = body as Record<string, unknown>;
  const key = keys.find((candidate) => candidate.id === k);
  if (!key) return null;
  const expected = Buffer.from(signature(key, text));
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  if (typeof t !== "string" || !isUuid(t) || typeof r !== "string" || !isUuid(r) || !LINK_KINDS.includes(n as LinkKind)) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || typeof e !== "number" || (!endedToo && e <= now.getTime())) return null;
  return { tenantId: t, kind: n as LinkKind, recordId: r, linkVersion: v, expiresAt: new Date(e) };
}

/** The address of a link: `{slug}.<platform>/<kind>/<token>`. */
export function linkUrl(slug: string, kind: LinkKind, token: string, appUrl?: string): string {
  const platform = platformUrl(appUrl);
  return `${platform.protocol}//${slug}.${platform.host}/${kind}/${token}`;
}

/** What a record gives its link: its link_version and when its link ends. */
interface LinkTarget {
  linkVersion: number;
  expiresAt: Date;
  /** For an invoice: whether it was paid or voided long enough ago that its link has ended. */
  ended: boolean;
}

async function invoiceEndedAt(tx: Transaction, id: string, status: string): Promise<Date | null> {
  if (!INVOICE_ENDED.includes(status)) return null;
  const last = await tx.stateTransition.findFirst({
    where: { entityType: "invoice", entityId: id, toState: status },
    orderBy: { occurredAt: "desc" },
    select: { occurredAt: true },
  });
  return last?.occurredAt ?? null;
}

/** The link facts of a record of the company of the transaction, or null when there is none. */
async function targetOf(tx: Transaction, kind: LinkKind, id: string, now: Date): Promise<LinkTarget | null> {
  if (kind === "q") {
    const quote = await tx.quote.findUnique({ where: { id }, select: { linkVersion: true, validUntil: true, sentAt: true, location: { select: { timeZone: true } } } });
    if (!quote || !quote.sentAt) return null;
    return { linkVersion: quote.linkVersion, expiresAt: quoteLinkEnds(quote.validUntil, quote.location.timeZone), ended: false };
  }
  if (kind === "i") {
    const invoice = await tx.invoice.findUnique({ where: { id }, select: { linkVersion: true, issuedAt: true, status: true } });
    if (!invoice || !invoice.issuedAt) return null;
    const endedAt = await invoiceEndedAt(tx, id, invoice.status);
    const ended = endedAt !== null && endedAt.getTime() + INVOICE_LINK_AFTER_END_DAYS * DAY_MS <= now.getTime();
    return { linkVersion: invoice.linkVersion, expiresAt: new Date(invoice.issuedAt.getTime() + INVOICE_LINK_DAYS * DAY_MS), ended };
  }
  if (kind === "unsubscribe") {
    // An unsubscribe link has no end (PILOT-B8, decided); raising link_version of the customer ends it.
    const customer = await tx.customer.findUnique({ where: { id }, select: { linkVersion: true } });
    return customer ? { linkVersion: customer.linkVersion, expiresAt: UNSUBSCRIBE_LINK_END, ended: false } : null;
  }
  const visit = await tx.appointment.findUnique({ where: { id }, select: { linkVersion: true, endsAt: true } });
  return visit ? { linkVersion: visit.linkVersion, expiresAt: visit.endsAt, ended: false } : null;
}

/** The end of a quote link: the end of its last day in the time zone of its location, as the quote itself ends. */
export function quoteLinkEnds(validUntil: Date, timeZone: string): Date {
  return endOfDayInZone(validUntil.toISOString().slice(0, 10), timeZone);
}

/** The company of a link: its id signs the token, its slug names the host. */
export interface LinkCompany {
  id: string;
  slug: string;
}

/** The link of a record with these facts, or null after its end and without LINK_SIGNING_KEYS. No query. */
export function recordLink(company: LinkCompany, kind: LinkKind, recordId: string, linkVersion: number, expiresAt: Date, now: Date): string | null {
  if (expiresAt.getTime() <= now.getTime()) return null;
  const token = signLink({ tenantId: company.id, kind, recordId, linkVersion, expiresAt });
  return token ? linkUrl(company.slug, kind, token) : null;
}

/**
 * The link of a record for the company, or null: before a quote is sent or an invoice is issued, for an unknown record,
 * after the link has ended, and without LINK_SIGNING_KEYS. Runs in the transaction of the company.
 */
export async function linkFor(tx: Transaction, company: LinkCompany, kind: LinkKind, recordId: string, now: Date): Promise<string | null> {
  const target = await targetOf(tx, kind, recordId, now);
  if (!target || target.ended) return null;
  return recordLink(company, kind, recordId, target.linkVersion, target.expiresAt, now);
}

/**
 * The record that a link opens: its company and id. The company comes only from the hostname, as `slug`; the token must
 * name the same company, kind, record and the current link_version, and must not have ended. Null otherwise, which the
 * page answers with "not found". `endedToo` also returns an ended link, marked `ended`, so that an answer to it can name
 * the reason; the caller then changes nothing and shows nothing of the record (review of #564).
 */
export async function openLink(
  slug: string,
  kind: string,
  token: string,
  now: Date,
  options: ScopeOptions & { keys?: Key[]; endedToo?: boolean } = {},
): Promise<{ tenantId: string; kind: LinkKind; recordId: string; ended: boolean } | null> {
  const claims = readLink(token, now, options.keys, options.endedToo);
  if (!claims || claims.kind !== kind) return null;
  const company = await findCompany(slug, options);
  if (!company || company.status !== "active" || company.id !== claims.tenantId) return null;
  const target = await withTenant(company.id, (tx) => targetOf(tx, claims.kind, claims.recordId, now), options);
  // The token's own end is not enough: the record may end sooner since the link was made, such as a quote whose last
  // day was moved earlier or an invoice paid since (review of #520). Its end now counts as well.
  if (!target || target.linkVersion !== claims.linkVersion) return null;
  // An answer to a quote from a page opened before its end gets quote_expired from the quote, not "not found" from the
  // link (PILOT-B4, Done when 4): with endedToo the end of the link is left to the record.
  const ended = target.ended || target.expiresAt.getTime() <= now.getTime() || claims.expiresAt.getTime() <= now.getTime();
  if (!options.endedToo && ended) return null;
  return { tenantId: company.id, kind: claims.kind, recordId: claims.recordId, ended };
}
