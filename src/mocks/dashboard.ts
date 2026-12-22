import type { GraphQLFieldResolver } from "graphql";
import { ON_HOLD_DAYS } from "@/modules/reports/parts";
import { BOARD_LEAD_STATUSES, changeOf, monthsToCompare, ORDER_STATUS_BARS, RECEIVED_PAYMENT_STATUSES, weekOf, weeksUpTo } from "@/modules/reports/rules";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { openHours, type BusinessHours } from "@/ui/calendar-layout";
import { formatMoney } from "@/ui/format";
import { hasMessage, t } from "@/ui/messages";
import type { MockRecord } from "./store";

// The mock of ownerDashboard for the first screen of PILOT-F7. As the server, each number comes from the records of the
// list it opens, and a number whose list the person may not open is null. "Needs attention" lists waiting
// conversations, orders on hold and overdue invoices.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The payments Revenue counts, as the server's RECEIVED_PAYMENT_STATUSES; each less what was refunded of it. */
const RECEIVED = RECEIVED_PAYMENT_STATUSES;
const ACTIVE_ORDERS = ["CONFIRMED", "IN_PROGRESS", "ON_HOLD"];
const UNPAID = ["OPEN", "PARTIALLY_PAID"];
/** Entries of "Needs attention", as ATTENTION_MAX of the server. */
const ATTENTION_MAX = 10;
/** Invoices of the block Unpaid invoices, as TOP_UNPAID_MAX of the server (PILOT-F7.D8). */
const TOP_UNPAID_MAX = 5;
/** Entries of the block Activity, as ACTIVITY_DEFAULT and ACTIVITY_MAX of the server (PILOT-F7.D10). */
const ACTIVITY_DEFAULT = 10;
const ACTIVITY_MAX = 20;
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
  employees: Resolver;
  appointments: Resolver;
  timeOff: Resolver;
  customers: Resolver;
}

/** Rows of the block Team today, as TEAM_TODAY_MAX of the server (PILOT-F7.D22). */
const TEAM_TODAY_MAX = 20;

/** The block Customers, as TOP_CUSTOMERS_MAX and TOP_CUSTOMERS_DAYS of the server (PILOT-F7.D23). */
const TOP_CUSTOMERS_MAX = 5;
const TOP_CUSTOMERS_DAYS = 90;

/** Rows of one page of a list, as the largest page the lists give. */
const PAGE = 100;

export function dashboardResolvers(deps: {
  lists: DashboardLists;
  zoneOf: (context: GraphQLContext) => string;
  /** The chosen location, or the first one of the person; its opening hours stand for the shifts (D22). */
  locationOf: (context: GraphQLContext, locationId: string | null) => MockRecord | undefined;
  /** The locations the person is limited to, null for all, as StaffAccess.locationIds of the server. */
  locationIdsOf: (context: GraphQLContext) => readonly string[] | null;
}): { Query: Record<string, Resolver> } {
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
        // As the server: a location outside the person's locations is refused; the chosen one narrows every number that
        // has a location. New leads and Conversion count all locations.
        const at = args.locationId == null ? null : String(args.locationId);
        const reach = deps.locationIdsOf(context);
        if (at !== null && reach !== null && !reach.includes(at)) throw new AppError("FORBIDDEN", "The location is outside the locations of the person.");
        const here: Args = at === null ? {} : { locationId: at };
        const period = args.period as { from: string; to: string };
        const days = Math.round((Date.parse(period.to) - Date.parse(period.from)) / DAY_MS) + 1;
        const before = { from: new Date(Date.parse(period.from) - days * DAY_MS).toISOString().slice(0, 10), to: new Date(Date.parse(period.from) - DAY_MS).toISOString().slice(0, 10) };
        const within = (value: unknown, range: { from: string; to: string }) => dayOf(value) >= range.from && dayOf(value) <= range.to;
        const payments = session.can("payment.read") ? await rows(deps.lists.payments, { status: RECEIVED, ...here }) : null;
        const received = (range: { from: string; to: string }) =>
          (payments ?? []).filter((payment) => within(payment.createdAt, range)).reduce((sum, payment) => sum + cents(payment.amount) - cents(payment.refunded), BigInt(0));
        const orders = session.can("order.read") ? await rows(deps.lists.orders, { filter: { status: ACTIVE_ORDERS, ...here } }) : null;
        const leads = session.can("lead.read") ? await rows(deps.lists.leads, {}) : null;
        const open = session.can("invoice.read") ? await rows(deps.lists.invoices, { status: UNPAID, ...here }) : null;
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
        // The block Activity: the mock keeps no history of most records, so each record gives its last change, its
        // present status when it last changed, worded as the timeline of the server words it.
        const activityOf = async () => {
          if (!session.can("history.read")) return [];
          const all = async (permission: string, list: Resolver, listArgs: Args = {}) => (session.can(permission) ? await rows(list, listArgs) : []);
          const [leadRows, orderRows, invoiceRows, paymentRows] = await Promise.all([
            all("lead.read", deps.lists.leads),
            all("order.read", deps.lists.orders, { filter: { ...here } }),
            all("invoice.read", deps.lists.invoices, here),
            all("payment.read", deps.lists.payments, here),
          ]);
          return [
            ...leadRows.map((lead) => activity(lead, "LEAD", String(lead.contactName ?? "—"), t("timeline.leadStatus", { status: word("lead", lead.status) }))),
            ...orderRows.map((order) => activity(order, "SALES_ORDER", String(order.number), t("timeline.orderStatus", { number: String(order.number), status: word("salesOrder", order.status) }))),
            ...invoiceRows
              .filter((invoice) => invoice.status !== "DRAFT")
              .map((invoice) => {
                const number = String(invoice.number ?? invoice.id);
                return activity(invoice, "INVOICE", number, invoice.status === "OPEN" ? t("timeline.invoiceIssued", { number }) : t("timeline.invoiceStatus", { number, status: word("invoice", invoice.status) }));
              }),
            ...paymentRows.map((payment) => {
              const amount = (payment.amount ?? {}) as { amount?: string; currency?: string };
              const label = formatMoney(amount.amount ?? "0", amount.currency ?? "USD");
              return activity(payment, "PAYMENT", label, payment.status === "SUCCEEDED" ? t("timeline.paymentReceived", { amount: label }) : t("timeline.paymentStatus", { amount: label, status: word("payment", payment.status) }));
            }),
          ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
        };
        // PILOT-F7.D6: the stages of the first pipeline, each counted as the leads list of that stage.
        const first = session.can("lead.read") ? ((await deps.lists.pipelines(undefined, {}, context, info)) as MockRecord[])[0] : undefined;
        const pipeline: Record<string, unknown>[] | null = session.can("lead.read") ? [] : null;
        for (const stage of (first?.stages ?? []) as MockRecord[]) {
          const count = (await rows(deps.lists.leads, { filter: { pipelineId: first!.id, status: BOARD_LEAD_STATUSES, stageId: stage.id } })).length;
          pipeline!.push({ __typename: "DashboardStage", stage, count });
        }
        // PILOT-F7.D17: Monday to Sunday of this week (UTC in the mock), each day the open invoices due that day.
        const cashWeek = async () => {
          if (!session.can("invoice.read")) return null;
          const today = new Date().toISOString().slice(0, 10);
          const monday = Date.parse(today) - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
          const days = Array.from({ length: 7 }, (_, index) => new Date(monday + index * DAY_MS).toISOString().slice(0, 10));
          const result = [];
          for (const date of days) result.push({ __typename: "DashboardDay", date, amount: sum(await rows(deps.lists.invoices, { status: UNPAID, due: { from: date, to: date }, ...here })) });
          return result;
        };
        // PILOT-F7.D16: the last 30 days to today (UTC in the mock), each count that of its leads list.
        const conversion = async () => {
          if (!session.can("lead.read")) return null;
          const to = new Date().toISOString().slice(0, 10);
          const from = new Date(Date.parse(to) - 29 * DAY_MS).toISOString().slice(0, 10);
          const created = { from: `${from}T00:00:00.000Z`, to: new Date(Date.parse(to) + DAY_MS).toISOString() };
          const count = async (filter: Args) => (await rows(deps.lists.leads, { filter: { period: created, ...filter } })).length;
          return { __typename: "DashboardConversion", from, to, leads: await count({}), quoted: session.can("quote.read") ? await count({ quoted: true }) : null, won: await count({ status: ["WON"] }) };
        };
        // PILOT-F7.D24: a bar per status, each counted as the orders list of that status; completed ones of this week in
        // the zone of the company. Waiting: on hold for more than ON_HOLD_DAYS days, as "Needs attention" of the mock.
        const zone = deps.zoneOf(context);
        const week = weekOf(dateInZone(new Date(), zone));
        const thisWeek = { from: zonedToUtcOrThrow(week.from, "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(week.to, 1), "00:00", zone).toISOString() };
        const orderStatuses: Record<string, unknown>[] | null = session.can("order.read") ? [] : null;
        for (const status of orderStatuses ? ORDER_STATUS_BARS : []) {
          const completedIn = status === "COMPLETED" ? thisWeek : null;
          const listed = await rows(deps.lists.orders, { filter: { status: [status], completedIn, ...here } });
          const waiting = status === "ON_HOLD" ? listed.filter((order) => Date.parse(String(order.updatedAt)) < now - ON_HOLD_DAYS * DAY_MS).length : 0;
          orderStatuses!.push({ __typename: "DashboardOrderStatus", status, count: listed.length, waiting, completedFrom: completedIn?.from ?? null, completedTo: completedIn?.to ?? null });
        }
        // PILOT-F7.D22: today in the zone of the location, the employees of its list who have not left, each away with time
        // off today, working on a day the location is open, off otherwise, and with the count of their visits list today.
        const teamToday = async () => {
          if (!session.can("employee.read") || !session.can("schedule.read")) return null;
          const locationId = args.locationId == null ? null : String(args.locationId);
          const location = deps.locationOf(context, locationId);
          if (!location) return [];
          const place = String(location.timeZone ?? zone);
          const date = dateInZone(new Date(), place);
          const day = { from: zonedToUtcOrThrow(date, "00:00", place).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", place).toISOString() };
          const staff = (await rows(deps.lists.employees, { locationId }))
            .filter((employee) => typeof employee.leftOn !== "string" || employee.leftOn >= date)
            .slice(0, TEAM_TODAY_MAX);
          const away = (await deps.lists.timeOff(undefined, { period: day, employeeIds: staff.map((employee) => employee.id) }, context, info)) as MockRecord[];
          const open = openHours(location.businessHours as BusinessHours, date).length > 0;
          const result = [];
          for (const employee of staff) {
            const mine = away.filter((entry) => (entry.employee as MockRecord | undefined)?.id === employee.id);
            const last = mine.reduce((latest, entry) => Math.max(latest, Date.parse(String(entry.endsAt)) - 1), 0);
            const visits = (await rows(deps.lists.appointments, { period: day, employeeIds: [employee.id], locationId })).length;
            result.push({
              __typename: "DashboardTeamMember",
              employee,
              status: mine.length > 0 ? "AWAY" : open ? "WORKING" : "OFF",
              awayUntil: mine.length > 0 ? dateInZone(new Date(last), place) : null,
              visits,
            });
          }
          return result;
        };
        // PILOT-F7.D23: the new customers of this month against the same days of last month, and the five who paid the
        // most in 90 days, each the sum of their payments list with the same filter; archived customers left out.
        const spanOf = (range: { from: string; to: string }) => ({ from: zonedToUtcOrThrow(range.from, "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(range.to, 1), "00:00", zone).toISOString() });
        const newCustomers = async () => {
          if (!session.can("customer.read")) return null;
          const months = monthsToCompare(dateInZone(new Date(), zone));
          const count = async (range: { from: string; to: string }) => (await rows(deps.lists.customers, { filter: { created: spanOf(range) } })).length;
          const [now, before] = [await count(months.now), await count(months.before)];
          return { __typename: "DashboardNewCustomers", count: now, change: changeOf(BigInt(now), BigInt(before)), ...spanOf(months.now) };
        };
        const topCustomers = async () => {
          if (!session.can("customer.read") || !session.can("payment.read")) return null;
          const today = dateInZone(new Date(), zone);
          const span = spanOf({ from: addDays(today, -(TOP_CUSTOMERS_DAYS - 1)), to: today });
          const listed = new Map((await rows(deps.lists.customers, {})).map((customer) => [customer.id, customer]));
          const totals = new Map<string, bigint>();
          for (const payment of await rows(deps.lists.payments, { status: RECEIVED, period: span })) {
            const id = (payment.customer as MockRecord | undefined)?.id;
            if (id && listed.has(id)) totals.set(id, (totals.get(id) ?? BigInt(0)) + cents(payment.amount) - cents(payment.refunded));
          }
          return [...totals]
            .sort(([a, x], [b, y]) => (y > x ? 1 : y < x ? -1 : a.localeCompare(b)))
            .slice(0, TOP_CUSTOMERS_MAX)
            .map(([id, amount]) => ({ __typename: "DashboardTopCustomer", customer: listed.get(id), amount: money(amount), ...span }));
        };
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
          // A field with an argument: the default resolver calls it with the arguments.
          recentActivity: async ({ first }: { first?: number | null }) => (await activityOf()).slice(0, Math.min(Math.max(first ?? ACTIVITY_DEFAULT, 1), ACTIVITY_MAX)),
          // Overdue ones first by due date, then the largest balance, as readTopUnpaid of the server.
          topUnpaid: [
            ...[...overdue].sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt))),
            ...(open ?? []).filter((invoice) => !overdue.includes(invoice)).sort((a, b) => (cents(b.balance) > cents(a.balance) ? 1 : cents(b.balance) < cents(a.balance) ? -1 : 0)),
          ].slice(0, TOP_UNPAID_MAX),
          // PILOT-F7.D2: the last 8 weeks, each from the same records as its list.
          weeks: weeksUpTo(period.to).map((week) => ({ __typename: "DashboardWeek", start: week.from, revenue: payments ? money(received(week)) : null, newLeads: leads ? leadsIn(week) : null })),
          pipeline,
          cashWeek: await cashWeek(),
          conversion: await conversion(),
          orderStatuses,
          teamToday: await teamToday(),
          newCustomers: await newCustomers(),
          topCustomers: await topCustomers(),
        };
      },
    },
  };
}

function entry(reason: string, type: string, record: MockRecord, label: string, since: unknown) {
  return { __typename: "AttentionItem", reason, since: String(since ?? record.createdAt), subject: { __typename: "Subject", type, id: record.id, label } };
}

/** The word of a status, as the status badges show it. */
function word(machine: string, status: unknown): string {
  const key = `status.${machine}.${String(status)}`;
  return hasMessage(key) ? t(key as never) : String(status);
}

function activity(record: MockRecord, type: string, label: string, title: string) {
  return {
    __typename: "TimelineItem",
    id: `activity-${record.id}`,
    kind: `${type.toLowerCase()}.status`,
    title,
    subject: { __typename: "Subject", type, id: record.id, label },
    actor: { __typename: "Actor", type: "SYSTEM", id: null, name: t("timeline.actor.system") },
    occurredAt: String(record.updatedAt ?? record.createdAt),
  };
}
