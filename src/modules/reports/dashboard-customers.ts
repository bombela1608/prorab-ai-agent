import type { Prisma } from "@/generated/prisma/client";
import { customersByIds, customersWhere } from "@/modules/crm";
import { paymentsWhere } from "@/modules/finance";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { addDays, dateInZone } from "@/platform/time/zones";
import { changeOf, monthsToCompare, RECEIVED_PAYMENT_STATUSES } from "./rules";

// The block "Customers" of the dashboard (PILOT-F7.D23, #548): the new customers of this month against the same days of
// last month, and the customers who paid the most in the last 90 days. Each number is read with the filter of the list
// it opens: `customers(filter: { created })` and `payments(customerId, status, period)`.

/** The customers of the top list; the block has room for five rows. */
export const TOP_CUSTOMERS_MAX = 5;
/** The days of the top list, today included: a quarter, long enough for customers who pay once a season. */
export const TOP_CUSTOMERS_DAYS = 90;

type Instants = (range: { from: string; to: string }) => { from: Date; to: Date };

/**
 * New customers of this month and the change against last month, in the zone of the company, or null without
 * customer.read. A customer has no location, so the number is of all locations. Cost: two counts.
 */
export async function readNewCustomers(context: RequestContext, input: { zone: string; days: Instants }) {
  if (!context.can("customer.read")) return null;
  const months = monthsToCompare(dateInZone(context.now, input.zone));
  const created = (range: { from: string; to: string }) => {
    const span = input.days(range);
    return { from: span.from.toISOString(), to: span.to.toISOString() };
  };
  const count = (range: { from: string; to: string }) => withTenant(context.tenantId, (tx) => tx.customer.count({ where: customersWhere(context, { created: created(range) }) }));
  const [now, before] = await Promise.all([count(months.now), count(months.before)]);
  return { count: now, change: changeOf(BigInt(now), BigInt(before)), ...created(months.now) };
}

/**
 * The customers who paid the most in the last 90 days, most first, each with the sum of their payments list with the
 * same filter; or null without customer.read and payment.read. Payments count as revenue does: less their settled
 * refunds. Archived and merged customers are left out, as the customers list leaves them out. Cost: one grouped sum over
 * the customers who paid in the period, one read of their settled refunds, then the read of at most five customers.
 */
export async function readTopCustomers(context: RequestContext, input: { zone: string; days: Instants; locationId: string | null; known: { oldest: string | null } }) {
  if (!context.can("customer.read") || !context.can("payment.read")) return null;
  const today = dateInZone(context.now, input.zone);
  const span = input.days({ from: addDays(today, -(TOP_CUSTOMERS_DAYS - 1)), to: today });
  const period = { from: span.from.toISOString(), to: span.to.toISOString() };
  return withTenant(context.tenantId, async (tx) => {
    const paid = await paymentsWhere(tx, context, { status: RECEIVED_PAYMENT_STATUSES, period, locationId: input.locationId }, input.known);
    const where: Prisma.PaymentWhereInput = { AND: [paid, { customer: customersWhere(context, {}) }] };
    // Each customer's payments less their settled refunds (#647). A refund can move a customer down, so every customer
    // who paid in the period is summed before the first five are taken.
    const sums = await tx.payment.groupBy({ by: ["customerId"], where, _sum: { amount: true } });
    const refunds = await tx.refund.findMany({ where: { settledAt: { not: null }, payment: { is: where } }, select: { amount: true, payment: { select: { customerId: true } } } });
    const net = new Map(sums.map((row) => [row.customerId, row._sum.amount ?? BigInt(0)]));
    for (const refund of refunds) net.set(refund.payment.customerId, (net.get(refund.payment.customerId) ?? BigInt(0)) - refund.amount);
    const top = [...net.entries()]
      .filter(([, amount]) => amount > BigInt(0))
      .sort(([a, x], [b, y]) => (x === y ? a.localeCompare(b) : x > y ? -1 : 1))
      .slice(0, TOP_CUSTOMERS_MAX);
    const customers = await customersByIds(tx, context, top.map(([customerId]) => customerId));
    return top.map(([customerId, amount]) => ({ customer: customers.get(customerId), amount, ...period }));
  });
}
