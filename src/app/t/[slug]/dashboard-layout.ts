// Where each block of the first screen goes (PILOT-F7, #485). At 1280 px a grid of 12 columns, in rows:
// 1 the four numbers; 2 revenue by week (8) and Needs attention (4); 3 today and this week (8) and My tasks (4);
// 4 lead pipeline, waiting conversations and top unpaid invoices (4 each); 5 recent payments and activity (6 each).
// Below that one column, in the order a person on the phone looks first: numbers, today, what needs attention, own
// tasks, waiting conversations, leads, revenue, the week, unpaid invoices, payments, activity.
// Blocks not built yet are left out. The blocks of the left and the right column start at their own column, and the
// grid fills a gap with the next block that fits ("dense"), so a missing block leaves no hole.

export const DASHBOARD_GRID = "grid grid-cols-1 gap-4 lg:grid-flow-row-dense lg:grid-cols-12";

/** The classes of each slot: its order on the phone, then its order, column and width at 1280 px. */
export const SLOT = {
  numbers: "order-1 lg:order-1 lg:col-span-12",
  revenue: "order-7 lg:order-2 lg:col-span-8 lg:col-start-1",
  attention: "order-3 lg:order-3 lg:col-span-4 lg:col-start-9",
  /** Quotes to approve (PILOT-F7 D11): under Needs attention, in the same column; on the phone right after it. */
  approvals: "order-3 lg:order-3 lg:col-span-4 lg:col-start-9",
  today: "order-2 lg:order-4 lg:col-span-8 lg:col-start-1",
  week: "order-8 lg:order-4 lg:col-span-8",
  tasks: "order-4 lg:order-5 lg:col-span-4 lg:col-start-9",
  pipeline: "order-6 lg:order-6 lg:col-span-4",
  waiting: "order-5 lg:order-7 lg:col-span-4",
  unpaid: "order-9 lg:order-8 lg:col-span-4",
  payments: "order-10 lg:order-9 lg:col-span-6",
  activity: "order-11 lg:order-10 lg:col-span-6",
} as const;
