// Where each block of the first screen goes (PILOT-F7, #485, second wave #523). At 1280 px a grid of 12 columns, in rows:
// 0 the checklist Getting started (12), only for a company that has not finished it; 1 the four numbers; 2 revenue by
// week (8) and Needs attention (4); 3 today and this week (8) and My tasks (4); 4 lead pipeline, waiting conversations
// and top unpaid invoices (4 each); 5 recent payments and activity (6 each); 6 quotes with the customer, conversion and
// cash expected this week (4 each); 7 overdue follow-ups and AI activity (6 each); 8 orders by status and team today (6
// each, third wave #549, #547), 9 customers (6, #548). The crew view is part of Today.
// Below that one column, in the order a person on the phone looks first: the checklist, numbers, today, what needs
// attention, quotes to approve, own tasks, overdue follow-ups, waiting conversations, leads, revenue, the week, unpaid invoices, payments,
// activity, then quotes with the customer, cash this week, conversion, AI activity, orders by status, team today and customers last.
// The choice of period and location (D25) sits between the checklist and the numbers, on the phone too.
// Blocks not built yet are left out. The blocks of the left and the right column start at their own column, and the
// grid fills a gap with the next block that fits ("dense"), so a missing block leaves no hole.

export const DASHBOARD_GRID = "grid grid-cols-1 gap-4 lg:grid-flow-row-dense lg:grid-cols-12";

/** The classes of each slot: its order on the phone, then its order, column and width at 1280 px. */
export const SLOT = {
  // The choice of period and location (D25), right above the numbers it changes, on both widths.
  filters: "order-0 lg:order-0 lg:col-span-12",
  gettingStarted: "order-first lg:order-first lg:col-span-12",
  numbers: "order-1 lg:order-1 lg:col-span-12",
  revenue: "order-9 lg:order-2 lg:col-span-8 lg:col-start-1",
  attention: "order-3 lg:order-3 lg:col-span-4 lg:col-start-9",
  /** Quotes to approve (PILOT-F7 D11): under Needs attention, in the same column; on the phone right after it. */
  approvals: "order-4 lg:order-3 lg:col-span-4 lg:col-start-9",
  today: "order-2 lg:order-4 lg:col-span-8 lg:col-start-1",
  week: "order-10 lg:order-4 lg:col-span-8",
  tasks: "order-5 lg:order-5 lg:col-span-4 lg:col-start-9",
  followUps: "order-6 lg:order-14 lg:col-span-6",
  pipeline: "order-8 lg:order-6 lg:col-span-4",
  waiting: "order-7 lg:order-7 lg:col-span-4",
  unpaid: "order-11 lg:order-8 lg:col-span-4",
  payments: "order-12 lg:order-9 lg:col-span-6",
  activity: "order-13 lg:order-10 lg:col-span-6",
  quotes: "order-14 lg:order-11 lg:col-span-4",
  conversion: "order-16 lg:order-12 lg:col-span-4",
  cashWeek: "order-15 lg:order-13 lg:col-span-4",
  aiActivity: "order-17 lg:order-15 lg:col-span-6",
  orders: "order-18 lg:order-16 lg:col-span-6",
  /** Team today (PILOT-F7.D22): beside the orders, last on the phone. */
  team: "order-19 lg:order-17 lg:col-span-6",
  /** Customers (PILOT-F7.D23): new this month and who paid the most; beside the orders, last on the phone. */
  customers: "order-20 lg:order-18 lg:col-span-6",
} as const;
