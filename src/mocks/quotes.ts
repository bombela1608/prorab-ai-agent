import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";
import { dateInZone } from "@/platform/time/zones";
import { quoteLead, type MockActor } from "./leads";
import type { MockRecord, Store } from "./store";

// The example quotes of alpha for the list of PILOT-F4: one or more in each view, a sent one with days left and one on its
// last day, and a quote replaced by its second revision. The list itself is the generic list of the mock, filtered by status.

/** How long a quote stays valid, as in "Quote valid until" in docs/state-machines.md. */
const VALID_DAYS = 30;
const FIRST_NUMBER = 1001;

/** The link of a sent quote: the mock of the portal opens any token that ends with the slug of alpha. */
const LINK_BASE = "http://alpha.localhost:3000/q/";
const linkOf = (id: string) => `${LINK_BASE}${id}.alpha`;

const money = (cents: number) => ({ __typename: "Money", amount: String(cents), currency: "USD" });
const ref = (type: string, id: string) => ({ __ref: type, id });

interface Seed {
  status: string;
  /** Days from today to the last day; negative is past. */
  lastDayIn: number;
  description: string;
  cents: number;
  customer: number;
  revision?: number;
  /** The seed index of the quote this revision replaces. */
  revises?: number;
}

const SEEDS: Seed[] = [
  { status: "DRAFT", lastDayIn: VALID_DAYS, description: "Water heater replacement, 50 gal", cents: 245000, customer: 0 },
  { status: "SENT", lastDayIn: 5, description: "Kitchen drain line cleaning", cents: 32000, customer: 1 },
  { status: "SENT", lastDayIn: 0, description: "Sump pump install", cents: 118000, customer: 2 },
  { status: "PENDING_APPROVAL", lastDayIn: VALID_DAYS, description: "Whole-house repipe, PEX", cents: 980000, customer: 3 },
  { status: "ACCEPTED", lastDayIn: 12, description: "Garbage disposal swap", cents: 46000, customer: 0 },
  { status: "DECLINED", lastDayIn: 3, description: "Bathroom fan and duct", cents: 54000, customer: 1 },
  { status: "EXPIRED", lastDayIn: -4, description: "Gas line to the range", cents: 72000, customer: 2 },
  { status: "SUPERSEDED", lastDayIn: 9, description: "Tankless water heater", cents: 410000, customer: 3 },
  { status: "SENT", lastDayIn: 20, description: "Tankless water heater, with recirculation", cents: 455000, customer: 3, revision: 2, revises: 7 },
  { status: "WITHDRAWN", lastDayIn: 15, description: "Outdoor spigot", cents: 18000, customer: 0 },
];

/** The quotes of alpha for its customers and first location, in the zone of that location. */
export function quoteRecords(
  customers: MockRecord[],
  location: { id: string; timeZone: string },
  author: { id: string; name: string },
  services: { id: string }[] = [],
  now: number = Date.now(),
  /** The order that the accepted example quote made: a request of its customer without a visit. */
  order: MockRecord | null = null,
): Record<string, MockRecord[]> {
  if (customers.length === 0) return { Quote: [] };
  const today = Date.parse(`${dateInZone(new Date(now), location.timeZone)}T12:00:00Z`);
  const ids = SEEDS.map(() => newId());
  const quotes = SEEDS.map((seed, index): MockRecord => {
    const createdAt = new Date(now - (SEEDS.length - index) * DAY_MS).toISOString();
    const accepted = seed.status === "ACCEPTED" && order !== null;
    const customer = accepted ? { id: (order.customer as { id: string }).id } : customers[seed.customer % customers.length];
    const number = `Q-${FIRST_NUMBER + (seed.revises ?? index)}`;
    const total = money(seed.cents);
    const sent = seed.status !== "DRAFT" && seed.status !== "PENDING_APPROVAL";
    return {
      __typename: "Quote",
      id: ids[index],
      createdAt,
      updatedAt: createdAt,
      version: 1,
      number,
      revision: seed.revision ?? 1,
      status: seed.status,
      customer: ref("Customer", customer.id),
      location: ref("Location", location.id),
      lead: null,
      address: null,
      message: null,
      lines: [{ __typename: "DocumentLine", id: newId(), orderLineId: null, catalogItem: services.length > 0 ? ref("CatalogItem", services[index % services.length].id) : null, description: seed.description, quantity: "1", unitPrice: total, discount: null, taxRate: "0", total }],
      subtotal: total,
      discount: money(0),
      tax: money(0),
      total,
      validUntil: new Date(today + seed.lastDayIn * DAY_MS).toISOString().slice(0, 10),
      publicUrl: sent ? linkOf(ids[index]) : null,
      sentAt: sent ? createdAt : null,
      viewedAt: null,
      acceptedName: accepted ? String((customers.find((entry) => entry.id === customer.id)?.displayName as string | undefined) ?? "") : null,
      acceptedNote: null,
      acceptedAt: accepted ? createdAt : null,
      declineReason: null,
      order: accepted ? ref("SalesOrder", order.id) : null,
      pdf: null,
      createdBy: { __typename: "Actor", type: "MEMBER", id: author.id, name: author.name },
      approval: null,
      supersedes: seed.revises === undefined ? null : ref("Quote", ids[seed.revises]),
      supersededBy: seed.status === "SUPERSEDED" ? ref("Quote", ids[SEEDS.findIndex((other) => other.revises === index)]) : null,
    };
  });
  return { Quote: quotes };
}

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;
type LineInput = { catalogItemId?: string | null; description?: string | null; quantity: string; unitPrice?: { amount: bigint | string } | null; discount?: { amount: bigint | string } | null };
type Priced = { errors: unknown[]; priced?: { subtotal: bigint; discount: bigint; tax: bigint; total: bigint }; lines?: MockRecord[] };

export interface QuoteDeps {
  storeOf: (tenantId: string) => Store;
  /** Prices lines as the server does, as for orders. */
  priceLines: (store: Store, lenient: boolean, lines: LineInput[]) => Priced;
  actorOf: (context: GraphQLContext) => MockActor;
  /** The role of the person, for the limits of sending. */
  roleOf: (context: GraphQLContext) => string;
  /** The members who may approve a quote of this author: active owners and admins, never the author. */
  approversOf: (tenantId: string, author: { id: string; name: string }) => { id: string; name: string }[];
}

/** Limits of sending without an approval, as decided in PILOT-B4: operations up to 10% below the list and 10,000 dollars. */
const OPERATIONS_DISCOUNT_PERCENT = 10;
const OPERATIONS_TOTAL_CENTS = 1_000_000;
const UNLIMITED_ROLES = ["Owner", "Admin"];
const PERCENT = 100;

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

/** A request for approval that waits for one of these members. */
function requestOf(approvers: { id: string; name: string }[], now: string): MockRecord {
  return {
    __typename: "ApprovalRequest",
    id: newId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    action: "quote.send",
    summary: "",
    decision: null,
    decidedAt: null,
    decidedBy: null,
    comment: null,
    approvers: approvers.map((member) => ({ __typename: "Membership", ...member })),
    expiresAt: null,
  };
}

/** The note of an acceptance by phone and the comment of a rejection: needed, and as long as a message at most. */
const NOTE_MAX = 2000;

/**
 * quoteSave, quoteSubmit, quoteRevise and quoteWithdraw of PILOT-B4 for the pages of PILOT-F4. quoteSave: a new draft is numbered, only a draft changes, an old version is
 * refused with the quote as it is now, and the lines are priced as for orders. The rest of the quote mock is generic.
 */
export function quoteResolvers(deps: QuoteDeps) {
  const quoteSave: Resolver = (_parent, args, context) => {
    const session = allowed(context, "quote.manage");
    const store = deps.storeOf(session.tenantId);
    const input = args.input as { customerId: string; leadId?: string | null; locationId: string; addressId?: string | null; lines: LineInput[]; validUntil?: string | null; message?: string | null };
    let quote = typeof args.id === "string" ? store.get("Quote", args.id) : null;
    if (typeof args.id === "string" && !quote) return { quote: null, errors: [error("NOT_FOUND", null, "No quote has this id.", ["id"])] };
    if (quote && typeof args.version === "number" && args.version !== quote.version) {
      return { quote, errors: [error("CONFLICT", "version_old", "The quote was changed in the meantime.")] };
    }
    if (quote && quote.status !== "DRAFT") return { quote, errors: [error("INVALID_TRANSITION", null, "Only a draft can be changed.")] };
    const result = input.lines.length === 0 ? { errors: [], priced: { subtotal: BigInt(0), discount: BigInt(0), tax: BigInt(0), total: BigInt(0) }, lines: [] } : deps.priceLines(store, false, input.lines);
    if (!result.priced) return { quote, errors: result.errors };
    const now = new Date().toISOString();
    const fields = {
      customer: ref("Customer", input.customerId),
      lead: input.leadId ? ref("Lead", input.leadId) : null,
      location: ref("Location", input.locationId),
      address: null,
      lines: (result.lines ?? []).map((line) => ({ ...line, __typename: "DocumentLine", orderLineId: null })),
      subtotal: money(Number(result.priced.subtotal)),
      discount: money(Number(result.priced.discount)),
      tax: money(Number(result.priced.tax)),
      total: money(Number(result.priced.total)),
      validUntil: input.validUntil ?? (quote?.validUntil as string | undefined) ?? new Date(Date.now() + VALID_DAYS * DAY_MS).toISOString().slice(0, 10),
      message: input.message ?? null,
      updatedAt: now,
    };
    if (quote) {
      Object.assign(quote, fields, { version: Number(quote.version) + 1 });
    } else {
      const actor = deps.actorOf(context);
      quote = store.put({
        __typename: "Quote",
        id: newId(),
        createdAt: now,
        version: 1,
        number: `Q-${FIRST_NUMBER + store.all("Quote").length}`,
        revision: 1,
        status: "DRAFT",
        createdBy: { __typename: "Actor", ...actor },
        ...fields,
      });
    }
    return { quote, errors: [] };
  };
  /** The quote for a step of the workflow, or the refusal: unknown id or old version. */
  function load(context: GraphQLContext, args: Args, permission = "quote.manage") {
    const session = allowed(context, permission);
    const store = deps.storeOf(session.tenantId);
    const quote = store.get("Quote", String(args.id));
    if (!quote) return { refusal: { quote: null, errors: [error("NOT_FOUND", null, "No quote has this id.", ["id"])] } };
    if (typeof args.version === "number" && args.version !== quote.version) return { refusal: { quote, errors: [error("CONFLICT", "version_old", "The quote was changed in the meantime.")] } };
    return { store, quote, tenantId: session.tenantId };
  }

  /** Whether the author may send without an approval: no limit for owner and admin; operations within 10% and 10,000. */
  function withinLimits(store: Store, role: string, quote: MockRecord): boolean {
    if (UNLIMITED_ROLES.includes(role)) return true;
    if (role !== "Operations") return false;
    if (BigInt((quote.total as { amount: string }).amount) > BigInt(OPERATIONS_TOTAL_CENTS)) return false;
    return (quote.lines as { catalogItem?: { id: string } | null; quantity: string; unitPrice: { amount: string }; discount?: { amount: string } | null }[]).every((line) => {
      const item = line.catalogItem ? store.get("CatalogItem", line.catalogItem.id) : null;
      const list = BigInt((item?.basePrice as { amount: string } | undefined)?.amount ?? line.unitPrice.amount);
      const quantity = Number(line.quantity);
      const charged = BigInt(Math.round(Number(line.unitPrice.amount) * quantity)) - BigInt(line.discount?.amount ?? 0);
      const listed = BigInt(Math.round(Number(list) * quantity));
      return charged * BigInt(PERCENT) >= listed * BigInt(PERCENT - OPERATIONS_DISCOUNT_PERCENT);
    });
  }

  const quoteSubmit: Resolver = (_parent, args, context) => {
    const loaded = load(context, args);
    if (loaded.refusal) return loaded.refusal;
    const { store, quote, tenantId } = loaded;
    if (quote.status !== "DRAFT") return { quote, errors: [error("INVALID_TRANSITION", null, "Only a draft can be sent.")] };
    if ((quote.lines as unknown[]).length === 0) return { quote, errors: [error("VALIDATION", "required", "Add at least one service.", ["lines"])] };
    const now = new Date().toISOString();
    const sent = withinLimits(store, deps.roleOf(context), quote);
    const author = quote.createdBy as { id: string; name: string };
    const approval = sent ? (quote.approval ?? null) : requestOf(deps.approversOf(tenantId, author), now);
    Object.assign(quote, { status: sent ? "SENT" : "PENDING_APPROVAL", sentAt: sent ? now : null, publicUrl: sent ? linkOf(quote.id) : null, approval, updatedAt: now, version: Number(quote.version) + 1 });
    const lead = sent && quote.lead ? store.get("Lead", (quote.lead as { id: string }).id) : null;
    if (lead) quoteLead(store, lead, quote.customer as { id: string }, deps.actorOf(context));
    return { quote, errors: [] };
  };

  /** The sent quote is replaced by a new draft with the next revision, the same number and the same lines. */
  const quoteRevise: Resolver = (_parent, args, context) => {
    const loaded = load(context, args);
    if (loaded.refusal) return loaded.refusal;
    const { store, quote } = loaded;
    if (quote.status !== "SENT") return { quote, errors: [error("INVALID_TRANSITION", null, "Only a sent quote can be revised.")] };
    const now = new Date().toISOString();
    const next = store.put({
      ...quote,
      id: newId(),
      createdAt: now,
      updatedAt: now,
      version: 1,
      revision: Number(quote.revision) + 1,
      status: "DRAFT",
      validUntil: new Date(Date.now() + VALID_DAYS * DAY_MS).toISOString().slice(0, 10),
      sentAt: null,
      viewedAt: null,
      publicUrl: null,
      supersedes: ref("Quote", quote.id),
      supersededBy: null,
      createdBy: { __typename: "Actor", ...deps.actorOf(context) },
    });
    Object.assign(quote, { status: "SUPERSEDED", supersededBy: ref("Quote", next.id), updatedAt: now, version: Number(quote.version) + 1 });
    return { quote: next, errors: [] };
  };

  /** A draft, a quote waiting for approval or a sent one is withdrawn; the reason is kept by the server, not shown here. */
  const quoteWithdraw: Resolver = (_parent, args, context) => {
    const loaded = load(context, args);
    if (loaded.refusal) return loaded.refusal;
    const { quote } = loaded;
    if (!["DRAFT", "PENDING_APPROVAL", "SENT"].includes(String(quote.status))) return { quote, errors: [error("INVALID_TRANSITION", null, "This quote can no longer be withdrawn.")] };
    Object.assign(quote, { status: "WITHDRAWN", updatedAt: new Date().toISOString(), version: Number(quote.version) + 1 });
    return { quote, errors: [] };
  };

  /** The approver sends a quote that waits; nobody approves their own quote. */
  const decide = (decision: "APPROVED" | "REJECTED"): Resolver => (_parent, args, context) => {
    const loaded = load(context, args, "quote.approve");
    if (loaded.refusal) return loaded.refusal;
    const { quote } = loaded;
    if (quote.status !== "PENDING_APPROVAL") return { quote, errors: [error("INVALID_TRANSITION", null, "Only a quote that waits can be approved or sent back.")] };
    const actor = deps.actorOf(context);
    if ((quote.createdBy as { id: string }).id === actor.id) return { quote, errors: [error("GUARD_FAILED", "own_quote", "Nobody approves or rejects their own quote.")] };
    const comment = typeof args.comment === "string" ? args.comment.trim() : "";
    if (decision === "REJECTED" && !comment) return { quote, errors: [error("VALIDATION", "required", "Say what to change.", ["comment"])] };
    if (comment.length > NOTE_MAX) return { quote, errors: [error("VALIDATION", "too_long", "The comment is too long.", ["comment"])] };
    const now = new Date().toISOString();
    const approval = {
      ...((quote.approval as MockRecord | null) ?? requestOf([], now)),
      decision,
      decidedAt: now,
      decidedBy: { __typename: "Membership", id: actor.id, name: actor.name },
      comment: comment || null,
      approvers: [],
      updatedAt: now,
    };
    const sent = decision === "APPROVED";
    Object.assign(quote, { status: sent ? "SENT" : "DRAFT", sentAt: sent ? now : null, publicUrl: sent ? linkOf(quote.id) : null, approval, updatedAt: now, version: Number(quote.version) + 1 });
    return { quote, errors: [] };
  };

  /** An acceptance given outside the platform, such as by phone, with the note of the member who took it. */
  const quoteAccept: Resolver = (_parent, args, context) => {
    const loaded = load(context, args);
    if (loaded.refusal) return loaded.refusal;
    const { quote } = loaded;
    const note = typeof args.note === "string" ? args.note.trim() : "";
    if (!note) return { quote, errors: [error("VALIDATION", "required", "Say how the customer agreed.", ["note"])] };
    if (note.length > NOTE_MAX) return { quote, errors: [error("VALIDATION", "too_long", "The note is too long.", ["note"])] };
    if (quote.status !== "SENT") return { quote, errors: [error("INVALID_TRANSITION", null, "Only a sent quote can be accepted.")] };
    const now = new Date().toISOString();
    Object.assign(quote, { status: "ACCEPTED", acceptedAt: now, acceptedName: null, acceptedNote: note, updatedAt: now, version: Number(quote.version) + 1 });
    return { quote, errors: [] };
  };

  return { Mutation: { quoteSave, quoteSubmit, quoteRevise, quoteWithdraw, quoteApprove: decide("APPROVED"), quoteReject: decide("REJECTED"), quoteAccept } };
}
