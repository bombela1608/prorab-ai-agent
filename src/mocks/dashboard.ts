import type { GraphQLFieldResolver } from "graphql";
import { BOARD_LEAD_STATUSES, changeOf, weeksUpTo } from "@/modules/reports/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import type { MockRecord } from "./store";

// The mock of ownerDashboard for the first screen of PILOT-F7. As the server, each number comes from the records of the
// list it opens, and a number whose list the person may not open is null. "Needs attention" lists waiting
// conversations, orders on hold and overdue invoices.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const RECEIVED = ["SUCCEEDED", "PARTIALLY_REFUNDED"];
const ACTIVE_ORDERS = ["CONFIRMED", "IN_PROGRESS", "ON_HOLD"];
const UNPAID = ["OPEN", "PARTIALLY_PAID"];
/** Entries of "Needs attention", as ATTENTION_MAX of the server. */
const ATTENTION_MAX = 10;
const DAY_MS = 86_400_000;

const cents = (value: unknown) => BigInt(String((value as { amount?: string } | null)?.amount ?? "0"));
const money = (amount: bigint) => ({ __typename: "Money", amount: String(amount), currency: "USD" });
const dayOf = (value: unknown) => String(value ?? "").slice(0, 10);

/** The list resolvers of the mock, so each number is that of the list it opens, with its range and location. */
export interface DashboardLists {
  orders: Resolver;
  invoices: Resolver;
  payments: Resolver;
  leads: Resolver;
  conversations: Resolver;
  pipelines: Resolver;
}

/** Rows of one page of a list, as the largest page the lists give. */
const PAGE = 100;

export function dashboardResolvers(deps: { lists: DashboardLists }): { Query: Record<string, Resolver> } {
  return {
    Query: {
      ownerDashboard: async (_parent, args, context, info) => {
        const session = allowed(context, "report.read");
        // Every page of a list, as the person would page through it.
        const rows = async (list: Resolver, listArgs: Args) => {
          const all: MockRecord[] = [];
          let after: string | null = null;
          do {
            const page = (await list(undefined, { ...listArgs, first: PAGE, after }, context, info)) as { nodes: MockRecord[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
            all.push(...page.nodes);
            after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
          } while (after);
          return all;
        };
        const period = args.period as { from: string; to: string };
        const days = Math.round((Date.parse(period.to) - Date.parse(period.from)) / DAY_MS) + 1;
        const before = { from: new Date(Date.parse(period.from) - days * DAY_MS).toISOString().slice(0, 10), to: new Date(Date.parse(period.from) - DAY_MS).toISOString().slice(0, 10) };
        const within = (value: unknown, range: { from: string; to: string }) => dayOf(value) >= range.from && dayOf(value) <= range.to;
        const payments = session.can("payment.read") ? await rows(deps.lists.payments, { status: RECEIVED }) : null;
        const received = (range: { from: string; to: string }) =>
          (payments ?? []).filter((payment) => within(payment.createdAt, range)).reduce((sum, payment) => sum + cents(payment.amount) - cents(payment.refunded), BigInt(0));
        const orders = session.can("order.read") ? await rows(deps.lists.orders, { filter: { status: ACTIVE_ORDERS } }) : null;
        const leads = session.can("lead.read") ? await rows(deps.lists.leads, {}) : null;
        const open = session.can("invoice.read") ? await rows(deps.lists.invoices, { status: UNPAID }) : null;
        const now = Date.now();
        const overdue = (open ?? []).filter((invoice) => invoice.isOverdue === true || (invoice.dueAt !== null && invoice.dueAt !== undefined && Date.parse(String(invoice.dueAt)) < now));
        const waiting = session.can("conversation.read") ? await rows(deps.lists.conversations, { filter: { status: ["HUMAN_QUEUED"] } }) : [];
        const leadsIn = (range: { from: string; to: string }) => (leads ?? []).filter((lead) => within(lead.createdAt, range)).length;
        const revenue = received(period);
        const earlier = received(before);
        const attention = [
          ...waiting.map((conversation) => entry("CONVERSATION_WAITING", "CONVERSATION", conversation, String(conversation.visitorName ?? "—"), conversation.waitingSince ?? conversation.lastMessageAt)),
          ...(orders ?? []).filter((order) => order.status === "ON_HOLD").map((order) => entry("ORDER_ON_HOLD", "SALES_ORDER", order, String(order.number), order.updatedAt)),
          ...overdue.map((invoice) => entry("INVOICE_OVERDUE", "INVOICE", invoice, String(invoice.number ?? invoice.id), invoice.dueAt)),
        ]
          .sort((a, b) => a.since.localeCompare(b.since))
          .slice(0, ATTENTION_MAX);
        // PILOT-F7.D6: the stages of the first pipeline, each counted as the leads list of that stage.
        const first = session.can("lead.read") ? ((await deps.lists.pipelines(undefined, {}, context, info)) as MockRecord[])[0] : undefined;
        const pipeline: Record<string, unknown>[] | null = session.can("lead.read") ? [] : null;
        for (const stage of (first?.stages ?? []) as MockRecord[]) {
          const count = (await rows(deps.lists.leads, { filter: { pipelineId: first!.id, status: BOARD_LEAD_STATUSES, stageId: stage.id } })).length;
          pipeline!.push({ __typename: "DashboardStage", stage, count });
        }
        const sum = (records: MockRecord[]) => money(records.reduce((total, invoice) => total + cents(invoice.balance), BigInt(0)));
        return {
          __typename: "OwnerDashboard",
          revenue: payments ? money(revenue) : null,
          revenueChange: payments && earlier > BigInt(0) ? ((Number(revenue) - Number(earlier)) / Number(earlier)).toFixed(4) : null,
          activeOrders: orders ? orders.length : null,
          newLeads: leads ? leadsIn(period) : null,
          newLeadsChange: leads ? changeOf(BigInt(leadsIn(period)), BigInt(leadsIn(before))) : null,
          unpaid: open ? sum(open) : null,
          overdue: open ? sum(overdue) : null,
          today: [],
          attention,
          // PILOT-F7.D2: the last 8 weeks, each from the same records as its list.
          weeks: weeksUpTo(period.to).map((week) => ({ __typename: "DashboardWeek", start: week.from, revenue: payments ? money(received(week)) : null, newLeads: leads ? leadsIn(week) : null })),
          pipeline,
        };
      },
    },
  };
}

function entry(reason: string, type: string, record: MockRecord, label: string, since: unknown) {
  return { __typename: "AttentionItem", reason, since: String(since ?? record.createdAt), subject: { __typename: "Subject", type, id: record.id, label } };
}
