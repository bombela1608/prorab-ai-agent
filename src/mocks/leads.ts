import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { mvpMachines, nextStatus } from "@/platform/transitions/table";
import { orderHistoryOf } from "./visit-history";
import type { MockRecord, Store } from "./store";
import { HOUR_MS } from "@/platform/time/units";

// The mock of the leads of MVP-F5. It keeps the rules of MVP-B6 that the pages show: a lead needs a name, a phone or an
// email; a move sends the one event that leads to the status of the stage; qualifying needs a need and a contact and
// links or creates the customer; a lost lead has a reason; "not a request" is spam, a duplicate or not served.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** Who acts in the mock: the member of the session, with the name that history and notes show. */
export interface MockActor {
  type: "MEMBER";
  id: string;
  name: string;
}

/** What the leads mock takes from api.ts, so the two files do not import each other. */
export interface LeadDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  actorOf: (context: GraphQLContext) => MockActor;
  /** True if the person sees only their own leads. */
  ownOnly: (context: GraphQLContext, permission: string) => boolean;
}

/** Longest name; longest need, note and reason. See "Texts" in docs/milestones/README.md#values. */
const NAME_MAX = 200;
const TEXT_MAX = 2000;

/** The reasons of "not a request", as the lead workflow names them. */
export const DISQUALIFY_REASONS = ["spam", "duplicate", "not_served"] as const;

/** Events that leadMove sends. Others have their own operation: a reason for lead_lost, an order for order_created. */
const MOVE_EVENTS = new Set(["contact_made", "qualified", "quote_sent"]);

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const refused = (lead: MockRecord | null, code: string, reason: string | null, message: string, field: string[] | null = null) => ({
  lead,
  errors: [error(code, reason, message, field)],
});

const ref = (type: string, id: string) => ({ __ref: type, id });
const ago = (now: number, hours: number) => new Date(now - hours * HOUR_MS).toISOString();
/** The leads mock keeps real times, so the age of a new lead is right next to the examples, which are hours old. */
const nowIso = () => new Date().toISOString();
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

interface Stage {
  __typename: "PipelineStage";
  id: string;
  name: string;
  position: number;
  leadStatus: string;
  slaMinutes: number | null;
  leadCount: number;
}

/** The stages of a new company, as MVP-B6 creates them. */
const DEFAULT_STAGES: [string, string][] = [
  ["New", "NEW"],
  ["Contacted", "CONTACTED"],
  ["Qualified", "QUALIFIED"],
  ["Won", "WON"],
  ["Lost", "LOST"],
];

/** The sources of a new company, as MVP-B6 creates them. */
const DEFAULT_SOURCES: [string, string][] = [
  ["Phone", "phone"],
  ["Email", "email"],
  ["Website", "manual"],
  ["Referral", "manual"],
  ["Other", "manual"],
];

const base = (typename: string, at: string) => ({
  __typename: typename,
  id: newId(),
  createdAt: at,
  updatedAt: at,
  version: 1,
});

/** The pipeline and sources every company has, and for alpha example customers and leads in each status. */
export function leadRecords(withExamples: boolean, now = Date.now()): Record<string, MockRecord[]> {
  const created = ago(now, 24 * 30);
  const stages: Stage[] = DEFAULT_STAGES.map(([name, leadStatus], position) => ({
    __typename: "PipelineStage",
    id: newId(),
    name,
    position,
    leadStatus,
    slaMinutes: null,
    leadCount: 0,
  }));
  const pipeline = {
    ...base("Pipeline", created),
    name: "Main pipeline",
    stages,
  } as MockRecord;
  const sources = DEFAULT_SOURCES.map(
    ([name, kind]) =>
      ({
        ...base("LeadSource", created),
        name,
        kind,
        active: true,
      }) as MockRecord,
  );
  if (!withExamples) return { Pipeline: [pipeline], LeadSource: sources };

  const contact = (kind: string, value: string) => ({
    __typename: "CustomerContact",
    id: newId(),
    name: null,
    kind,
    value,
    isPrimary: true,
  });
  const money = (amount: number) => ({
    __typename: "Money",
    amount: String(amount),
    currency: "USD",
  });
  const customer = (displayName: string, phone: string, email: string, hours: number) =>
    ({
      ...base("Customer", ago(now, hours)),
      kind: "PERSON",
      displayName,
      contacts: [contact("PHONE", phone), contact("EMAIL", email)],
      addresses: [
        {
          __typename: "CustomerAddress",
          id: newId(),
          label: "Home",
          address: { __typename: "Address", line1: `${12 + hours} Pine St`, line2: null, city: "San Francisco", region: "CA", postalCode: "94110", country: "US", latitude: null, longitude: null },
          accessNotes: null,
        },
      ],
      owner: null,
      locale: "en-US",
      custom: {},
      balance: money(0),
      lifetimeValue: money(0),
    }) as MockRecord;
  const customers = [
    customer("Jane Stone", "+14155550133", "jane@stone.example", 24 * 200),
    customer("Rachel Cole", "+14155550150", "rachel@cole.example", 24 * 40),
    customer("Kim Moss", "+14155550177", "kim@moss.example", 24 * 90),
  ];
  const stageOf = (status: string) => stages.find((stage) => stage.leadStatus === status)!;
  const source = (name: string) => ref("LeadSource", sources.find((entry) => entry.name === name)!.id);
  const lead = (fields: {
    status: string;
    name: string | null;
    hours: number;
    source: string;
    phone?: string;
    email?: string;
    need?: string;
    value?: number;
    customer?: MockRecord;
    lostReason?: string;
  }) =>
    ({
      ...base("Lead", ago(now, fields.hours)),
      status: fields.status,
      stage: stageOf(fields.status === "DISQUALIFIED" ? "NEW" : fields.status),
      source: source(fields.source),
      customer: fields.customer ? ref("Customer", fields.customer.id) : null,
      contactName: fields.name,
      contactPhone: fields.phone ?? null,
      contactEmail: fields.email ?? null,
      need: fields.need ?? null,
      estimatedValue: fields.value ? money(fields.value) : null,
      owner: null,
      lostReason: fields.lostReason ?? null,
      order: null,
      firstResponseDueAt: null,
      custom: {},
    }) as MockRecord;
  const leads = [
    lead({
      status: "NEW",
      name: "Maria Perez",
      hours: 3,
      source: "Phone",
      phone: "+14155550101",
      need: "Leaking pipe under the kitchen sink",
    }),
    lead({
      status: "NEW",
      name: "J. Stone",
      hours: 2,
      source: "Website",
      phone: "+14155550133",
      need: "AC does not cool, 2nd floor",
      value: 40000,
    }),
    lead({
      status: "NEW",
      name: "Sam Ortiz",
      hours: 26,
      source: "Referral",
      phone: "+14155550112",
    }),
    lead({
      status: "CONTACTED",
      name: "Oak Dental",
      hours: 50,
      source: "Email",
      email: "office@oakdental.example",
      need: "Monthly cleaning of the office",
    }),
    lead({
      status: "CONTACTED",
      name: "Tom Reed",
      hours: 75,
      source: "Phone",
      phone: "+14155550145",
      need: "New outlet in the garage",
    }),
    lead({
      status: "QUALIFIED",
      name: "Rachel Cole",
      hours: 120,
      source: "Referral",
      phone: "+14155550150",
      need: "Bathroom remodel",
      value: 120000,
      customer: customers[1],
    }),
    lead({
      status: "WON",
      name: "Kim Moss",
      hours: 240,
      source: "Phone",
      phone: "+14155550177",
      need: "Water heater replacement",
      value: 64000,
      customer: customers[2],
    }),
    lead({
      status: "LOST",
      name: "Hill Cafe",
      hours: 300,
      source: "Email",
      email: "owner@hillcafe.example",
      need: "Grease trap cleaning",
      value: 34000,
      lostReason: "Chose another company",
    }),
    lead({
      status: "DISQUALIFIED",
      name: "Unknown caller",
      hours: 30,
      source: "Phone",
      phone: "+14155550199",
    }),
  ];
  const note = {
    ...base("Note", ago(now, 1)),
    subject: {
      __typename: "Subject",
      type: "LEAD",
      id: leads[1].id,
      label: "J. Stone",
    },
    body: "Prefers mornings",
    author: {
      __typename: "Actor",
      type: "MEMBER",
      id: null,
      name: "Rita Gomez",
    },
  } as MockRecord;
  return {
    Pipeline: [pipeline],
    LeadSource: sources,
    Customer: customers,
    Lead: leads,
    Note: [note],
  };
}

const transitionsOf = (store: Store) => store.singleton("leads:history", () => new Map<string, MockRecord[]>()) as Map<string, MockRecord[]>;

function remember(store: Store, lead: MockRecord, from: string | null, event: string, to: string, actor: MockActor, reason: string | null = null) {
  const list = transitionsOf(store).get(lead.id) ?? [];
  list.unshift({
    __typename: "Transition",
    id: newId(),
    subjectType: "LEAD",
    from: from?.toLowerCase() ?? null,
    event,
    to: to.toLowerCase(),
    actor: { __typename: "Actor", ...actor },
    reason,
    occurredAt: nowIso(),
  });
  transitionsOf(store).set(lead.id, list);
}

/** The history of a lead, newest first, ending with its creation. */
export function historyOf(store: Store, lead: MockRecord): MockRecord[] {
  const list = transitionsOf(store).get(lead.id) ?? [];
  const system = {
    __typename: "Actor",
    type: "SYSTEM",
    id: null,
    name: "Prorab",
  };
  const createdEntry = {
    __typename: "Transition",
    id: `${lead.id}-created`,
    subjectType: "LEAD",
    from: null,
    event: "created",
    to: "new",
    actor: system,
    reason: null,
    occurredAt: lead.createdAt,
  };
  return [...list, createdEntry] as MockRecord[];
}

const pipelineOf = (store: Store) => store.all("Pipeline")[0];
const stagesOf = (store: Store) => (pipelineOf(store)?.stages ?? []) as Stage[];

/** Moves a lead whose status changed in another way to the first stage with this status. */
function followStatus(store: Store, lead: MockRecord) {
  if (lead.status === "DISQUALIFIED") return;
  const current = lead.stage as Stage;
  if (current.leadStatus === lead.status) return;
  const stage = stagesOf(store).find((candidate) => candidate.leadStatus === lead.status);
  if (stage) lead.stage = stage;
}

function customerOf(store: Store, lead: MockRecord): MockRecord | null {
  const link = lead.customer as { id: string } | null;
  return link ? store.get("Customer", link.id) : null;
}

/** The customer with this phone or email, compared without formatting. */
export function knownCustomer(store: Store, phone: string | null, email: string | null): MockRecord | null {
  const phoneDigits = digits(phone).slice(-10);
  const mail = (email ?? "").trim().toLowerCase();
  return (
    store
      .all("Customer")
      .find((customer) =>
        ((customer.contacts ?? []) as { kind: string; value: string }[]).some(
          (entry) =>
            (entry.kind === "PHONE" && phoneDigits.length >= 7 && digits(entry.value).slice(-10) === phoneDigits) ||
            (entry.kind === "EMAIL" && mail && entry.value.toLowerCase() === mail),
        ),
      ) ?? null
  );
}

/** Links the customer with the phone or email of the lead, or creates one, as qualifying does. */
function linkCustomer(store: Store, lead: MockRecord) {
  if (customerOf(store, lead)) return;
  const known = knownCustomer(store, lead.contactPhone as string | null, lead.contactEmail as string | null);
  if (known) {
    lead.customer = ref("Customer", known.id);
    return;
  }
  const now = nowIso();
  const contacts = [
    lead.contactPhone
      ? {
          __typename: "CustomerContact",
          id: newId(),
          name: null,
          kind: "PHONE",
          value: lead.contactPhone,
          isPrimary: true,
        }
      : null,
    lead.contactEmail
      ? {
          __typename: "CustomerContact",
          id: newId(),
          name: null,
          kind: "EMAIL",
          value: lead.contactEmail,
          isPrimary: !lead.contactPhone,
        }
      : null,
  ].filter(Boolean);
  const zero = { __typename: "Money", amount: "0", currency: "USD" };
  const created = store.put({
    __typename: "Customer",
    id: newId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    kind: "PERSON",
    displayName: String(lead.contactName ?? lead.contactPhone ?? lead.contactEmail),
    contacts,
    addresses: [],
    owner: null,
    locale: null,
    custom: {},
    balance: zero,
    lifetimeValue: zero,
  });
  lead.customer = ref("Customer", created.id);
}

/** Why a lead cannot be qualified, or null. */
function qualifyProblem(lead: MockRecord) {
  if (!String(lead.need ?? "").trim()) return error("GUARD_FAILED", "need_missing", "The lead has no need.");
  if (!lead.contactPhone && !lead.contactEmail) return error("GUARD_FAILED", "contact_missing", "The lead has no phone and no email.");
  return null;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function leadResolvers(deps: LeadDeps) {
  const machine = () => mvpMachines().get("lead")!;

  /** A lead the person may see, or null. */
  function visible(context: GraphQLContext, store: Store, id: unknown, permission: string): MockRecord | null {
    const lead = typeof id === "string" ? store.get("Lead", id) : null;
    if (!lead) return null;
    if (deps.ownOnly(context, permission) && (lead.owner as { id?: string } | null)?.id !== deps.actorOf(context).id) return null;
    return lead;
  }

  /** Loads the lead of a change and checks its version. Returns the lead or the refusal. */
  function load(context: GraphQLContext, args: Args): { store: Store; lead: MockRecord } | { refusal: unknown } {
    const session = allowed(context, "lead.manage");
    const store = deps.storeOf(session.tenantId);
    const lead = visible(context, store, args.id, "lead.manage");
    if (!lead)
      return {
        refusal: refused(null, "NOT_FOUND", null, "No lead has this id.", ["id"]),
      };
    if (typeof args.version === "number" && args.version !== lead.version)
      return {
        refusal: refused(lead, "CONFLICT", "version_old", "The lead was changed in the meantime."),
      };
    return { store, lead };
  }

  /** Sends an event: checks the workflow, applies the change and remembers it in the history. */
  function send(context: GraphQLContext, store: Store, lead: MockRecord, event: string, change: () => void = () => {}, reason: string | null = null) {
    const from = String(lead.status);
    const to = nextStatus(machine(), from.toLowerCase(), event)?.toUpperCase();
    if (!to) return refused(lead, "INVALID_TRANSITION", null, `The event ${event} is not allowed in the status ${from.toLowerCase()}.`);
    change();
    Object.assign(lead, {
      status: to,
      version: Number(lead.version) + 1,
      updatedAt: nowIso(),
    });
    followStatus(store, lead);
    remember(store, lead, from, event, to, deps.actorOf(context), reason);
    return { lead, errors: [] };
  }

  function qualify(context: GraphQLContext, store: Store, lead: MockRecord) {
    const problem = qualifyProblem(lead);
    if (problem) return { lead, errors: [problem] };
    return send(context, store, lead, "qualified", () => linkCustomer(store, lead));
  }

  const Query: Record<string, Resolver> = {
    leads: (_parent, args, context) => {
      const session = allowed(context, "lead.read");
      const store = deps.storeOf(session.tenantId);
      const filter = (args.filter ?? {}) as {
        pipelineId?: string;
        status?: string[];
        stageId?: string;
        ownerId?: string;
        sourceId?: string;
        search?: string;
        period?: { from: string; to: string } | null;
        quoted?: boolean | null;
        staleSince?: string;
      };
      const search = text(filter.search).toLowerCase();
      // PILOT-F7.D16: the mock keeps no quotes, so a lead with a sent quote is one that reached Quoted or Won.
      const QUOTED_OR_WON = ["QUOTED", "WON"];
      const period = filter.period ? { from: new Date(filter.period.from).toISOString(), to: new Date(filter.period.to).toISOString() } : null;
      // As the server: leads without activity since then, ordered by their last activity (#562).
      const stale = filter.staleSince ? Date.parse(filter.staleSince) : null;
      const own = deps.ownOnly(context, "lead.read") ? deps.actorOf(context).id : null;
      const rows = store
        .all("Lead")
        .filter((lead) => !own || (lead.owner as { id?: string } | null)?.id === own)
        .filter((lead) => !filter.status?.length || filter.status.includes(String(lead.status)))
        .filter((lead) => !filter.stageId || (lead.stage as Stage).id === filter.stageId)
        .filter((lead) => !filter.ownerId || (lead.owner as { id?: string } | null)?.id === filter.ownerId)
        .filter((lead) => !filter.sourceId || (lead.source as { id: string }).id === filter.sourceId)
        .filter((lead) => !period || (String(lead.createdAt) >= period.from && String(lead.createdAt) < period.to))
        .filter((lead) => filter.quoted == null || QUOTED_OR_WON.includes(String(lead.status)) === filter.quoted)
        .filter(
          (lead) =>
            !search ||
            [lead.contactName, lead.contactPhone, lead.contactEmail, lead.need].some((value) =>
              String(value ?? "")
                .toLowerCase()
                .includes(search),
            ),
        )
        .filter((lead) => stale === null || Date.parse(leadLastActivity(store, lead)) < stale)
        .sort((a, b) => (stale === null ? String(a.createdAt).localeCompare(String(b.createdAt)) : leadLastActivity(store, a).localeCompare(leadLastActivity(store, b))) || a.id.localeCompare(b.id));
      if (args.sort !== "OLDEST_FIRST") rows.reverse();
      return deps.connection("LeadConnection", rows, args);
    },
    lead: (_parent, args, context) => {
      const session = allowed(context, "lead.read");
      return visible(context, deps.storeOf(session.tenantId), args.id, "lead.read");
    },
    leadSources: (_parent, _args, context) => {
      const session = allowed(context, "lead.read");
      return deps.storeOf(session.tenantId).all("LeadSource");
    },
    pipelines: (_parent, _args, context) => {
      const session = allowed(context, "lead.read");
      const store = deps.storeOf(session.tenantId);
      const leads = store.all("Lead").filter((lead) => lead.status !== "DISQUALIFIED");
      return store.all("Pipeline").map((pipeline) => ({
        ...pipeline,
        stages: (pipeline.stages as Stage[]).map((stage) => ({
          ...stage,
          leadCount: leads.filter((lead) => (lead.stage as Stage).id === stage.id).length,
        })),
      }));
    },
    notes: (_parent, args, context) => {
      const session = allowed(context, "note.read");
      const store = deps.storeOf(session.tenantId);
      const subject = args.subject as { type: string; id: string };
      const notes = store
        .all("Note")
        .filter((note) => (note.subject as { type: string; id: string }).type === subject.type && (note.subject as { id: string }).id === subject.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return deps.connection("NoteConnection", notes, args);
    },
    history: (_parent, args, context) => {
      const session = allowed(context, "history.read");
      const store = deps.storeOf(session.tenantId);
      const subject = args.subject as { type: string; id: string };
      // An order shows the changes of its visits (#254); the mock keeps no status changes of the order itself.
      if (subject.type === "SALES_ORDER") {
        const order = session.can("order.read") ? store.get("SalesOrder", subject.id) : null;
        return deps.connection("TransitionConnection", order ? orderHistoryOf(store, order) : [], args);
      }
      const lead = subject.type === "LEAD" ? visible(context, store, subject.id, "history.read") : null;
      return deps.connection("TransitionConnection", lead ? historyOf(store, lead) : [], args);
    },
  };

  const Mutation: Record<string, Resolver> = {
    leadSave: (_parent, args, context) => {
      const session = allowed(context, "lead.manage");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as Record<string, unknown>;
      const name = text(input.contactName);
      const phone = text(input.contactPhone);
      const email = text(input.contactEmail).toLowerCase();
      const need = text(input.need);
      if (!name && !phone && !email) return refused(null, "VALIDATION", "required", "Enter a name, a phone or an email.", ["input", "contactName"]);
      if (name.length > NAME_MAX) return refused(null, "VALIDATION", "too_long", "The name is too long.", ["input", "contactName"]);
      if (need.length > TEXT_MAX) return refused(null, "VALIDATION", "too_long", "The need is too long.", ["input", "need"]);
      if (phone && digits(phone).length < 7) return refused(null, "VALIDATION", "invalid", "This is not a phone number.", ["input", "contactPhone"]);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refused(null, "VALIDATION", "invalid", "This is not an email address.", ["input", "contactEmail"]);
      const source = store.get("LeadSource", String(input.sourceId));
      if (!source) return refused(null, "VALIDATION", "invalid", "Choose a source.", ["input", "sourceId"]);
      const value = input.estimatedValue as { amount: string; currency: string } | null | undefined;
      const fields = {
        contactName: name || null,
        contactPhone: phone || null,
        contactEmail: email || null,
        need: need || null,
        source: ref("LeadSource", source.id),
        estimatedValue: value
          ? {
              __typename: "Money",
              amount: String(value.amount),
              currency: value.currency,
            }
          : null,
        ...("customerId" in input
          ? {
              customer: input.customerId ? ref("Customer", String(input.customerId)) : null,
            }
          : {}),
      };
      const now = nowIso();
      // A new lead from a conversation: at most one per conversation, as the server keeps it (#164).
      const conversation = !args.id && input.conversationId ? store.get("Conversation", String(input.conversationId)) : null;
      if (!args.id && input.conversationId) {
        if (!conversation || !session.can("conversation.read")) return refused(null, "VALIDATION", "invalid", "The conversation does not exist.", ["input", "conversationId"]);
        const existing = store.deref(conversation.lead) as MockRecord | null;
        if (existing) return refused(existing, "CONFLICT", "conversation_has_lead", "This conversation has a lead already.", ["input", "conversationId"]);
      }
      if (!args.id) {
        const actor = deps.actorOf(context);
        const owner = deps.ownOnly(context, "lead.manage") ? { __typename: "Membership", id: actor.id, name: actor.name } : null;
        const first = stagesOf(store)[0];
        const lead = store.put({
          ...base("Lead", now),
          status: "NEW",
          stage: first,
          customer: null,
          owner,
          lostReason: null,
          order: null,
          firstResponseDueAt: null,
          custom: {},
          ...fields,
          conversation: conversation ? ref("Conversation", conversation.id) : null,
        });
        if (conversation) conversation.lead = ref("Lead", lead.id);
        return { lead, errors: [] };
      }
      const loaded = load(context, args);
      if ("refusal" in loaded) return loaded.refusal;
      Object.assign(loaded.lead, fields, {
        updatedAt: now,
        version: Number(loaded.lead.version) + 1,
      });
      return { lead: loaded.lead, errors: [] };
    },
    leadMove: (_parent, args, context) => {
      const loaded = load(context, args);
      if ("refusal" in loaded) return loaded.refusal;
      const { store, lead } = loaded;
      const stage = stagesOf(store).find((candidate) => candidate.id === args.stageId);
      if (!stage) return refused(lead, "VALIDATION", "invalid", "No stage has this id.", ["stageId"]);
      if (stage.leadStatus === lead.status) {
        Object.assign(lead, {
          stage,
          version: Number(lead.version) + 1,
          updatedAt: nowIso(),
        });
        return { lead, errors: [] };
      }
      const status = String(lead.status).toLowerCase();
      const events = machine()
        .rows.filter((row) => row.from === status && row.to === stage.leadStatus.toLowerCase() && MOVE_EVENTS.has(row.event))
        .map((row) => row.event);
      if (events.length !== 1) return refused(lead, "INVALID_TRANSITION", null, `No single event leads from ${status} to ${stage.leadStatus.toLowerCase()}.`);
      const result = events[0] === "qualified" ? qualify(context, store, lead) : send(context, store, lead, events[0]);
      if (result.errors.length === 0) lead.stage = stage;
      return result;
    },
    leadContact: (_parent, args, context) => {
      const loaded = load(context, args);
      return "refusal" in loaded ? loaded.refusal : send(context, loaded.store, loaded.lead, "contact_made");
    },
    leadQualify: (_parent, args, context) => {
      const loaded = load(context, args);
      return "refusal" in loaded ? loaded.refusal : qualify(context, loaded.store, loaded.lead);
    },
    leadLose: (_parent, args, context) => {
      const loaded = load(context, args);
      if ("refusal" in loaded) return loaded.refusal;
      const reason = text(args.reason);
      if (!reason) return refused(loaded.lead, "VALIDATION", "required", "Enter the reason.", ["reason"]);
      if (reason.length > TEXT_MAX) return refused(loaded.lead, "VALIDATION", "too_long", "The reason is too long.", ["reason"]);
      return send(context, loaded.store, loaded.lead, "lead_lost", () => (loaded.lead.lostReason = reason), reason);
    },
    leadDisqualify: (_parent, args, context) => {
      const loaded = load(context, args);
      if ("refusal" in loaded) return loaded.refusal;
      const { store, lead } = loaded;
      const reason = text(args.reason);
      if (!(DISQUALIFY_REASONS as readonly string[]).includes(reason)) return refused(lead, "VALIDATION", "invalid", "Choose spam, duplicate or not served.", ["reason"]);
      const original = reason === "duplicate" ? store.get("Lead", String(args.duplicateOfId ?? "")) : null;
      if (reason === "duplicate" && (!original || original.id === lead.id)) return refused(lead, "VALIDATION", "required", "Choose the other lead.", ["duplicateOfId"]);
      // As the server: no circle of duplicates of any length (#124).
      const seen = new Set<string>();
      for (let current: MockRecord | null = original; current && !seen.has(String(current.id)); current = store.get("Lead", String((current.duplicateOf as { id?: string } | null)?.id ?? ""))) {
        if (current.id === lead.id) return refused(lead, "VALIDATION", "invalid", "The other lead does not exist.", ["duplicateOfId"]);
        seen.add(String(current.id));
      }
      // The link to the original is kept, though the schema does not show it yet.
      return send(context, store, lead, "disqualified", () => (lead.duplicateOf = original ? ref("Lead", original.id) : null), reason);
    },
    leadReopen: (_parent, args, context) => {
      const loaded = load(context, args);
      if ("refusal" in loaded) return loaded.refusal;
      return send(context, loaded.store, loaded.lead, "reopened", () => (loaded.lead.lostReason = null));
    },
    noteAdd: (_parent, args, context) => {
      const session = allowed(context, "note.manage");
      const store = deps.storeOf(session.tenantId);
      const subject = args.subject as { type: string; id: string };
      const body = text(args.body);
      const fail = (reason: string, message: string) => ({
        note: null,
        errors: [error("VALIDATION", reason, message, ["body"])],
      });
      if (!body) return fail("required", "Write the note.");
      if (body.length > TEXT_MAX) return fail("too_long", "The note is too long.");
      const lead = subject.type === "LEAD" ? visible(context, store, subject.id, "note.manage") : null;
      const customer = subject.type === "CUSTOMER" ? store.get("Customer", subject.id) : null;
      // Notes of visits are on their order (MVP-F8).
      const order = subject.type === "SALES_ORDER" ? store.get("SalesOrder", subject.id) : null;
      if ((subject.type === "LEAD" && !lead) || (subject.type === "CUSTOMER" && !customer) || (subject.type === "SALES_ORDER" && !order) || !["LEAD", "CUSTOMER", "SALES_ORDER"].includes(subject.type))
        return {
          note: null,
          errors: [error("NOT_FOUND", null, "No lead has this id.", ["subject"])],
        };
      const label = lead ? String(lead.contactName ?? lead.contactPhone ?? lead.contactEmail) : customer ? String(customer.displayName) : order ? String(order.number) : subject.id;
      const note = store.put({
        ...base("Note", nowIso()),
        subject: { __typename: "Subject", ...subject, label },
        body,
        author: { __typename: "Actor", ...deps.actorOf(context) },
      });
      return { note, errors: [] };
    },
  };

  return { Query, Mutation };
}

/** Links the won example lead to the first example order, so its page can show the order that won it. */
export function linkWonOrder(store: Store): void {
  const [order] = store.all("SalesOrder");
  const won = store.all("Lead").find((lead) => lead.status === "WON");
  if (order && won) won.order = ref("SalesOrder", order.id);
}

/** An order wins a lead: it takes the customer of the order, links the order, and moves to the stage Won. MVP-B6. */
export function winLead(store: Store, lead: MockRecord, order: MockRecord, actor: MockActor): boolean {
  const from = String(lead.status);
  if (!["NEW", "CONTACTED", "QUALIFIED"].includes(from)) return false;
  Object.assign(lead, { status: "WON", customer: order.customer, order: ref("SalesOrder", order.id), version: Number(lead.version) + 1, updatedAt: nowIso() });
  followStatus(store, lead);
  remember(store, lead, from, "order_created", "WON", actor);
  return true;
}

/**
 * The last activity of a lead, as the server keeps it in lead.last_activity_at (#562): the latest of its own change, its
 * notes, its tasks made or done, and the messages of its conversation. The mock works it out when read.
 */
export function leadLastActivity(store: Store, lead: MockRecord): string {
  const onLead = (record: MockRecord) => {
    const subject = record.subject as { type?: string; id?: string } | null;
    return subject?.type === "LEAD" && subject.id === lead.id;
  };
  const conversationId = (lead.conversation as { id?: string } | null)?.id;
  const times = [
    String(lead.updatedAt),
    ...store.all("Note").filter(onLead).map((note) => String(note.createdAt)),
    ...store.all("Task").filter(onLead).flatMap((task) => [String(task.createdAt), ...(task.doneAt ? [String(task.doneAt)] : [])]),
    ...(conversationId ? store.all("Message").filter((message) => message.conversationId === conversationId).map((message) => String(message.createdAt)) : []),
  ];
  return times.map((time) => new Date(time).toISOString()).sort().at(-1)!;
}
