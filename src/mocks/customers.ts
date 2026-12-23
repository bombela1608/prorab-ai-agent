import type { GraphQLFieldResolver } from "graphql";
import { normalContact, searchDigits } from "@/modules/crm/rules";
import { formatMoney } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { settleCustomers } from "./invoices";
import { historyOf } from "./leads";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";

// The mock of the customers of MVP-F6. It keeps the rules of MVP-B6 that the pages show: phones as E.164 and emails in
// lower case; a phone or email of another customer gives `customer_known` with that customer; archived customers leave
// lists and search; open orders keep a customer from being archived; the timeline joins leads, orders and notes.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** What the customers mock takes from api.ts, so the two files do not import each other. */
export interface CustomerDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  actorOf: (context: GraphQLContext) => MockActor;
  ownOnly: (context: GraphQLContext, permission: string) => boolean;
  countryOf: (tenantId: string) => string;
}

/** Longest name; longest access notes. See "Texts" in docs/milestones/README.md#values. */
const NAME_MAX = 200;
const TEXT_MAX = 2000;
/** Orders in these statuses no longer keep a customer in use, as ENDED_ORDER_STATUSES on the server (#124). */
const ENDED_ORDERS = ["CLOSED", "CANCELLED"];
/** Invoices in these statuses keep a customer in use: a draft too, as PENDING_STATUSES on the server. */
const PENDING_INVOICES = ["DRAFT", "OPEN", "PARTIALLY_PAID"];
/** The records that move to the customer that stays in a merge (PILOT-B9). */
const MERGED_RECORDS = ["Lead", "Quote", "SalesOrder", "Invoice", "Payment", "Conversation"];

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const nowIso = () => new Date().toISOString();
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;

type Contact = { kind: string; value: string; name?: string | null; isPrimary?: boolean | null };

/** The value of a contact as it is compared: E.164, lower case, or the text. */
const normal = (contact: { kind: string; value: string }, country: string) => normalContact(contact.kind.toLowerCase(), contact.value, country);

export function customerResolvers(deps: CustomerDeps) {
  /** A customer the person may see: "own" are those they own and the customers of their orders. */
  function visible(context: GraphQLContext, store: Store, customer: MockRecord | null, permission: string): MockRecord | null {
    if (!customer) return null;
    if (!deps.ownOnly(context, permission)) return customer;
    const me = deps.actorOf(context).id;
    const own = idOf(customer.owner) === me || store.all("SalesOrder").some((order) => idOf(order.customer) === customer.id && order.createdById === me);
    return own ? customer : null;
  }

  /** The other active customer that has one of these phones or emails. */
  function known(store: Store, country: string, contacts: Contact[], exceptId: string | null): MockRecord | null {
    const wanted = contacts.filter((contact) => contact.kind !== "MESSENGER").map((contact) => `${contact.kind}:${normal(contact, country)}`);
    return (
      store
        .all("Customer")
        .find(
          (customer) =>
            customer.id !== exceptId &&
            !customer.archivedAt &&
            ((customer.contacts ?? []) as Contact[]).some((contact) => contact.kind !== "MESSENGER" && wanted.includes(`${contact.kind}:${normal(contact, country)}`)),
        ) ?? null
    );
  }

  function matches(customer: MockRecord, search: string, country: string): boolean {
    const digits = searchDigits(search);
    return (
      String(customer.displayName).toLowerCase().includes(search) ||
      ((customer.contacts ?? []) as Contact[]).some((contact) => {
        const value = normal(contact, country) ?? "";
        return value.toLowerCase().includes(search) || (digits !== "" && contact.kind === "PHONE" && value.includes(digits));
      })
    );
  }

  const Query: Record<string, Resolver> = {
    customers: (_parent, args, context) => {
      const session = allowed(context, "customer.read");
      const store = deps.storeOf(session.tenantId);
      const filter = (args.filter ?? {}) as { search?: string | null; kind?: string | null; ownerId?: string | null; created?: { from: unknown; to: unknown } | null };
      // Like the server: customers created in the period, `to` excluded (PILOT-F7.D23). ISO strings sort by time.
      const created = filter.created ? { from: new Date(String(filter.created.from)).toISOString(), to: new Date(String(filter.created.to)).toISOString() } : null;
      const search = text(filter.search).toLowerCase();
      const country = deps.countryOf(session.tenantId);
      const rows = store
        .all("Customer")
        .filter((customer) => !customer.archivedAt && visible(context, store, customer, "customer.read"))
        .filter((customer) => !filter.kind || customer.kind === filter.kind)
        .filter((customer) => !filter.ownerId || idOf(customer.owner) === filter.ownerId)
        .filter((customer) => !created || (String(customer.createdAt) >= created.from && String(customer.createdAt) < created.to))
        .filter((customer) => !search || matches(customer, search, country))
        .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)) || a.id.localeCompare(b.id));
      return deps.connection("CustomerConnection", rows, args);
    },
    customer: (_parent, args, context) => {
      const session = allowed(context, "customer.read");
      const store = deps.storeOf(session.tenantId);
      return visible(context, store, store.get("Customer", String(args.id)), "customer.read");
    },
    customerTimeline: (_parent, args, context) => {
      const session = allowed(context, "customer.read");
      const store = deps.storeOf(session.tenantId);
      const customer = visible(context, store, store.get("Customer", String(args.customerId)), "customer.read");
      if (!customer) return deps.connection("TimelineItemConnection", [], args);
      const subject = (type: string, id: string, label: string) => ({ __typename: "Subject", type, id, label });
      const leads = store.all("Lead").filter((lead) => idOf(lead.customer) === customer.id);
      const orders = store.all("SalesOrder").filter((order) => idOf(order.customer) === customer.id);
      const leadLabel = (lead: MockRecord) => String(lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? "");
      const items = [
        ...leads.flatMap((lead) =>
          historyOf(store, lead).map((entry) => ({
            __typename: "TimelineItem",
            id: `${entry.id}`,
            kind: entry.event === "created" ? "lead.created" : "lead.status",
            title: entry.event === "created" ? "Lead created" : `Lead: ${String(entry.to).charAt(0).toUpperCase()}${String(entry.to).slice(1)}`,
            subject: subject("LEAD", lead.id, leadLabel(lead)),
            actor: entry.actor,
            occurredAt: entry.occurredAt,
          })),
        ),
        ...orders.map((order) => ({
          __typename: "TimelineItem",
          id: `${order.id}-created`,
          kind: "order.created",
          title: `Order ${String(order.number)} created`,
          subject: subject("SALES_ORDER", order.id, String(order.number)),
          actor: { __typename: "Actor", type: "MEMBER", id: null, name: "Rita Gomez" },
          occurredAt: order.createdAt,
        })),
        ...store
          .all("Note")
          .filter((note) => {
            const about = note.subject as { type: string; id: string };
            return (about.type === "CUSTOMER" && about.id === customer.id) || (about.type === "LEAD" && leads.some((lead) => lead.id === about.id));
          })
          .map((note) => ({ __typename: "TimelineItem", id: note.id, kind: "note", title: note.body, subject: note.subject, actor: note.author, occurredAt: note.createdAt })),
        // As the server (#244): the visits of the orders, once booked and once more when their status moved on.
        ...store
          .all("Appointment")
          .filter((visit) => visit.status !== "HELD" && orders.some((order) => order.id === idOf(visit.order)))
          .flatMap((visit) => {
            const number = String(orders.find((order) => order.id === idOf(visit.order))!.number);
            const entry = (suffix: string, kind: string, title: string, occurredAt: unknown) => ({
              __typename: "TimelineItem",
              id: `${visit.id}-${suffix}`,
              kind,
              title,
              subject: subject("APPOINTMENT", visit.id, number),
              actor: { __typename: "Actor", type: "MEMBER", id: null, name: "Rita Gomez" },
              occurredAt,
            });
            const booked = entry("booked", "visit.confirmed", t("timeline.visitBooked", { number }), visit.createdAt);
            if (visit.status === "SCHEDULED") return [booked];
            const status = t(`status.appointment.${String(visit.status)}` as MessageKey);
            return [booked, entry("status", "visit.status", t("timeline.visitStatus", { number, status }), visit.updatedAt)];
          }),
        // As the server (#233): issued invoices and payments, with the person of the mock as the actor.
        ...store
          .all("Invoice")
          .filter((invoice) => idOf(invoice.customer) === customer.id && typeof invoice.issuedAt === "string")
          .map((invoice) => ({
            __typename: "TimelineItem",
            id: `${invoice.id}-issued`,
            kind: "invoice.issued",
            title: `Invoice ${String(invoice.number)} issued`,
            subject: subject("INVOICE", invoice.id, String(invoice.number)),
            actor: { __typename: "Actor", type: "MEMBER", id: null, name: "Rita Gomez" },
            occurredAt: invoice.issuedAt,
          })),
        ...store
          .all("Payment")
          .filter((payment) => idOf(payment.customer) === customer.id)
          .flatMap((payment) => {
            const amount = payment.amount as { amount: string; currency: string };
            const label = formatMoney(amount.amount, amount.currency);
            const entry = (suffix: string, title: string, occurredAt: unknown) => ({
              __typename: "TimelineItem",
              id: `${payment.id}-${suffix}`,
              kind: "payment.status",
              title,
              subject: subject("PAYMENT", payment.id, label),
              actor: { __typename: "Actor", type: "MEMBER", id: null, name: "Rita Gomez" },
              occurredAt,
            });
            const received = entry("received", `Payment of ${label} received`, payment.createdAt);
            return payment.status === "FAILED" ? [received, entry("returned", `Payment of ${label} taken back`, payment.updatedAt)] : [received];
          }),
      ].sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)));
      return deps.connection("TimelineItemConnection", items as MockRecord[], args);
    },
    invoices: (_parent, args, context) => {
      const session = allowed(context, "invoice.read");
      const store = deps.storeOf(session.tenantId);
      const statuses = (args.status as string[] | null | undefined) ?? null;
      const rows = store
        .all("Invoice")
        .filter((invoice) => !args.customerId || idOf(invoice.customer) === args.customerId)
        .filter((invoice) => !statuses || statuses.includes(String(invoice.status)))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return deps.connection("InvoiceConnection", rows, args);
    },
  };

  const Mutation: Record<string, Resolver> = {
    customerSave: (_parent, args, context) => {
      const session = allowed(context, "customer.manage");
      const store = deps.storeOf(session.tenantId);
      const country = deps.countryOf(session.tenantId);
      const input = args.input as { kind: string; displayName: string; contacts?: (Contact & { id?: string | null })[] | null; addresses?: Record<string, unknown>[] | null; ownerId?: string | null; locale?: string | null };
      const displayName = text(input.displayName);
      const errors = [];
      if (!displayName) errors.push(error("VALIDATION", "required", "Enter the name.", ["input", "displayName"]));
      else if (displayName.length > NAME_MAX) errors.push(error("VALIDATION", "too_long", "The name is too long.", ["input", "displayName"]));
      const contacts = (input.contacts ?? []).filter((contact) => text(contact.value));
      contacts.forEach((contact, index) => {
        if (!normal(contact, country)) {
          errors.push(error("VALIDATION", "invalid", contact.kind === "PHONE" ? "This is not a phone number." : "This is not an email address.", ["input", "contacts", String(index), "value"]));
        }
      });
      (input.addresses ?? []).forEach((address, index) => {
        if (String(address.accessNotes ?? "").length > TEXT_MAX) errors.push(error("VALIDATION", "too_long", "The notes are too long.", ["input", "addresses", String(index), "accessNotes"]));
      });
      const id = typeof args.id === "string" ? args.id : null;
      const current = id ? visible(context, store, store.get("Customer", id), "customer.manage") : null;
      if (id && !current) return { customer: null, errors: [error("NOT_FOUND", null, "No customer has this id.", ["id"])] };
      if (errors.length > 0) return { customer: current, errors };
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { customer: current, errors: [error("CONFLICT", "version_old", "The customer was changed in the meantime.")] };
      }
      const other = known(store, country, contacts, id);
      if (other) {
        const reachable = visible(context, store, other, "customer.read");
        return { customer: reachable, errors: [error("CONFLICT", "customer_known", "This phone or email belongs to another customer.", ["input", "contacts"])] };
      }
      const primaryKinds = new Set<string>();
      const fields = {
        kind: input.kind,
        displayName,
        locale: input.locale ?? null,
        contacts: contacts.map((contact) => {
          const isPrimary = !primaryKinds.has(contact.kind) && (contact.isPrimary ?? true);
          if (isPrimary) primaryKinds.add(contact.kind);
          return { __typename: "CustomerContact", id: contact.id ?? newId(), name: contact.name ?? null, kind: contact.kind, value: text(contact.value), isPrimary };
        }),
        ...(input.addresses
          ? {
              addresses: input.addresses.map((address) => ({
                __typename: "CustomerAddress",
                id: (address.id as string | null) ?? newId(),
                label: text(address.label) || null,
                address: { __typename: "Address", line2: null, latitude: null, longitude: null, ...(address.address as object) },
                accessNotes: text(address.accessNotes) || null,
              })),
            }
          : {}),
      };
      const now = nowIso();
      if (current) {
        Object.assign(current, fields, { updatedAt: now, version: Number(current.version) + 1 });
        return { customer: current, errors: [] };
      }
      const actor = deps.actorOf(context);
      const owner = deps.ownOnly(context, "customer.manage") ? { __typename: "Membership", id: actor.id, name: actor.name } : null;
      const zero = { __typename: "Money", amount: "0", currency: "USD" };
      const created = store.put({ __typename: "Customer", id: newId(), createdAt: now, updatedAt: now, version: 1, addresses: [], owner, custom: {}, balance: zero, lifetimeValue: zero, ...fields });
      return { customer: created, errors: [] };
    },
    customerArchive: (_parent, args, context) => {
      const session = allowed(context, "customer.manage");
      const store = deps.storeOf(session.tenantId);
      const current = visible(context, store, store.get("Customer", String(args.id)), "customer.manage");
      if (!current) return { customer: null, errors: [error("NOT_FOUND", null, "No customer has this id.", ["id"])] };
      if (typeof args.version === "number" && args.version !== current.version) {
        return { customer: current, errors: [error("CONFLICT", "version_old", "The customer was changed in the meantime.")] };
      }
      const inUse =
        store.all("SalesOrder").some((order) => idOf(order.customer) === current.id && !ENDED_ORDERS.includes(String(order.status))) ||
        store.all("Invoice").some((invoice) => idOf(invoice.customer) === current.id && PENDING_INVOICES.includes(String(invoice.status)));
      if (inUse) {
        return { customer: current, errors: [error("GUARD_FAILED", "customer_in_use", "The customer has open orders or unpaid invoices.")] };
      }
      if (!current.archivedAt) Object.assign(current, { archivedAt: nowIso(), updatedAt: nowIso(), version: Number(current.version) + 1 });
      return { customer: current, errors: [] };
    },
    customerMerge: (_parent, args, context) => {
      const session = allowed(context, "customer.manage");
      const store = deps.storeOf(session.tenantId);
      if (deps.ownOnly(context, "customer.manage")) return { customer: null, errors: [error("FORBIDDEN", null, "Merging needs customer.manage for all customers.")] };
      const sourceId = String(args.sourceId);
      const targetId = String(args.targetId);
      if (sourceId === targetId) return { customer: null, errors: [error("VALIDATION", "same_customer", "Choose two different customers.", ["targetId"])] };
      const source = store.get("Customer", sourceId);
      const target = store.get("Customer", targetId);
      if (!source) return { customer: null, errors: [error("NOT_FOUND", null, "No customer has this id.", ["sourceId"])] };
      if (!target) return { customer: null, errors: [error("NOT_FOUND", null, "No customer has this id.", ["targetId"])] };
      if (source.mergedIntoId || target.mergedIntoId) return { customer: target, errors: [error("GUARD_FAILED", "customer_merged", "One of the customers was merged already.")] };
      if (target.archivedAt) return { customer: target, errors: [error("GUARD_FAILED", "target_archived", "Restore the customer to merge into it.")] };
      // The records of the source move; a reference keeps its form.
      for (const typename of MERGED_RECORDS) {
        for (const record of store.all(typename).filter((entry) => idOf(entry.customer) === sourceId)) {
          record.customer = (record.customer as { __ref?: string }).__ref ? { __ref: "Customer", id: targetId } : target;
        }
      }
      for (const note of store.all("Note").filter((entry) => (entry.subject as { type: string; id: string }).type === "CUSTOMER" && (entry.subject as { id: string }).id === sourceId)) {
        store.put({ ...note, id: newId(), subject: { ...(note.subject as object), id: targetId, label: target.displayName } });
      }
      const country = deps.countryOf(session.tenantId);
      const kept = (target.contacts as Contact[]).map((contact) => `${contact.kind}:${normal(contact, country)}`);
      const added = (source.contacts as Contact[]).filter((contact) => !kept.includes(`${contact.kind}:${normal(contact, country)}`)).map((contact) => ({ ...contact, isPrimary: false }));
      const now = nowIso();
      Object.assign(target, {
        contacts: [...(target.contacts as Contact[]), ...added],
        addresses: [...(target.addresses as unknown[]), ...(source.addresses as unknown[])],
        updatedAt: now,
        version: Number(target.version) + 1,
      });
      Object.assign(source, { mergedIntoId: targetId, mergedInto: { __ref: "Customer", id: targetId }, archivedAt: source.archivedAt ?? now, updatedAt: now, version: Number(source.version) + 1 });
      // The balance and the money paid are counted again from the invoices and payments, as on the server.
      settleCustomers(store);
      return { customer: target, errors: [] };
    },
  };

  return { Query, Mutation };
}
