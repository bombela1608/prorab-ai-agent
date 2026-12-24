import type { GraphQLFieldResolver } from "graphql";
import { searchDigits } from "@/modules/crm/rules";
import { numberOf, numberPiece, SEARCH_MIN_CHARS, SEARCH_PER_KIND } from "@/modules/search/parts";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import type { MockRecord, Store } from "./store";

// The mock of `search` of PILOT-B10, with quotes, for the search in the top bar of PILOT-F9. It keeps what the page shows: at most 5
// of each kind, only kinds that the role may read, the range of the role through the lists of the other mocks, and an
// exact number such as SO-1 first.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** What the search mock takes from api.ts: the stores, and the lists that already know the range of the role. */
export interface SearchDeps {
  storeOf: (tenantId: string) => Store;
  /** The resolvers of `customers`, `leads`, `orders` and `invoices`. */
  lists: Record<string, Resolver>;
}

interface Found {
  type: string;
  id: string;
  label: string;
  detail: string | null;
  exact: boolean;
}

const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const phoneOf = (record: MockRecord) => ((record.contacts ?? []) as { kind: string; value: string }[]).find((contact) => contact.kind === "PHONE")?.value ?? null;

/** Records read from a list before the exact number is put first and the rest cut to SEARCH_PER_KIND: the largest page. */
const LIST_PAGE = 100;

/** At most SEARCH_PER_KIND records, the one with the exact number first. */
function firstOf(records: MockRecord[], number: string | null): MockRecord[] {
  return [...records.filter((record) => record.number === number), ...records.filter((record) => record.number !== number)].slice(0, SEARCH_PER_KIND);
}

export function searchResolvers(deps: SearchDeps) {
  /** The nodes of a list of another mock, read as the person, so only from the range of the role. */
  async function listed(field: string, args: Args, context: GraphQLContext): Promise<MockRecord[]> {
    const page = (await deps.lists[field]({}, { ...args, first: LIST_PAGE }, context, undefined as never)) as { nodes: MockRecord[] };
    return page.nodes;
  }

  const Query: Record<string, Resolver> = {
    search: async (_parent, args, context) => {
      const session = allowed(context, "self.read");
      const store = deps.storeOf(session.tenantId);
      const text = String(args.text ?? "").trim();
      if (text.length < SEARCH_MIN_CHARS) return [];
      const lower = text.toLowerCase();
      const digits = searchDigits(text);
      const number = numberOf(text);
      const customerName = (record: MockRecord) => String(store.get("Customer", idOf(record.customer) ?? "")?.displayName ?? "");
      const found: Found[] = [];

      if (session.can("customer.read")) {
        for (const customer of (await listed("customers", { filter: { search: text } }, context)).slice(0, SEARCH_PER_KIND)) {
          found.push({ type: "CUSTOMER", id: customer.id, label: String(customer.displayName), detail: phoneOf(customer), exact: false });
        }
      }
      if (session.can("lead.read")) {
        // The leads mock compares the text as typed; a phone is kept as E.164, so its digits are looked for too.
        const leads = await listed("leads", { filter: { search: digits || text } }, context);
        for (const lead of leads.slice(0, SEARCH_PER_KIND)) {
          const label = String(lead.contactName ?? (customerName(lead) || null) ?? lead.contactPhone ?? lead.contactEmail ?? lead.id);
          found.push({ type: "LEAD", id: lead.id, label, detail: (lead.contactPhone ?? lead.contactEmail ?? null) as string | null, exact: false });
        }
      }
      if (session.can("quote.read")) {
        // As on the server: one line per number, the revision that replaced the others.
        const quotes = store
          .all("Quote")
          .filter((quote) => quote.status !== "SUPERSEDED")
          .filter((quote) => (numberPiece(text) ? String(quote.number).toLowerCase().includes(lower) : customerName(quote).toLowerCase().includes(lower)))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        for (const quote of firstOf(quotes, number)) {
          found.push({ type: "QUOTE", id: quote.id, label: String(quote.number), detail: customerName(quote), exact: quote.number === number });
        }
      }
      if (session.can("order.read")) {
        for (const order of firstOf(await listed("orders", { filter: { search: text } }, context), number)) {
          found.push({ type: "SALES_ORDER", id: order.id, label: String(order.number), detail: customerName(order), exact: order.number === number });
        }
      }
      if (session.can("invoice.read")) {
        const invoices = (await listed("invoices", {}, context))
          .filter((invoice) => invoice.number)
          .filter((invoice) => (numberPiece(text) ? String(invoice.number).toLowerCase().includes(lower) : customerName(invoice).toLowerCase().includes(lower)));
        for (const invoice of firstOf(invoices, number)) {
          found.push({ type: "INVOICE", id: invoice.id, label: String(invoice.number), detail: customerName(invoice), exact: invoice.number === number });
        }
      }
      if (session.can("conversation.read")) {
        const conversations = store
          .all("Conversation")
          .filter((conversation) =>
            [conversation.visitorName, conversation.visitorEmail, customerName(conversation)].some((value) => String(value ?? "").toLowerCase().includes(lower)) ||
            (digits !== "" && String(conversation.visitorPhone ?? "").replace(/\D/g, "").includes(digits)),
          )
          .slice(0, SEARCH_PER_KIND);
        for (const conversation of conversations) {
          const label = String(conversation.visitorName ?? (customerName(conversation) || conversation.visitorPhone) ?? conversation.id);
          found.push({ type: "CONVERSATION", id: conversation.id, label, detail: (conversation.visitorPhone ?? conversation.visitorEmail ?? null) as string | null, exact: false });
        }
      }

      return [...found.filter((entry) => entry.exact), ...found.filter((entry) => !entry.exact)].map((entry) => ({
        __typename: "SearchResult",
        subject: { __typename: "Subject", type: entry.type, id: entry.id, label: entry.label },
        detail: entry.detail,
      }));
    },
  };
  return { Query };
}
