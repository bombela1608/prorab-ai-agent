import { rateOn } from "@/modules/catalog/queries";
import { CANCELLATION_SETTING, cancellationRule, DEFAULT_CANCELLATION, type CancellationRule } from "@/modules/company/settings";
import { createInvoice } from "@/modules/finance/billing";
import { COUNTING_PAYMENT_STATUSES } from "@/modules/finance/rules";
import type { CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import { HOUR_MS } from "@/platform/time/units";
import { dateInZone } from "@/platform/time/zones";
import type { Effect, Guard } from "@/platform/transitions/definitions";
import { t } from "@/ui/messages";

// The rule for late cancelling: PILOT-B6 "Cancelling" in docs/milestones/pilot/backend.md (#451).

const tasks = () => import("@/modules/tasks/commands");

/** Visits that still take place: the next of them decides whether a cancellation is late. */
const COMING_VISITS = ["held", "scheduled", "en_route", "arrived"];
/** A fee invoice is no invoice of an order: its balance would count against a cancelled order, whose balance is zero. */
const FEE_INVOICE_KIND = "standalone";
/** The tax rate of a fee that the company does not tax. */
const UNTAXED = "0";

/** The rule of the company, or the start value. */
export async function cancellationRuleOf(tx: Transaction): Promise<CancellationRule> {
  const row = await tx.tenantSetting.findFirst({ where: { key: CANCELLATION_SETTING }, select: { value: true } });
  const parsed = row ? cancellationRule.safeParse(row.value) : null;
  return parsed?.success ? parsed.data : DEFAULT_CANCELLATION;
}

/** Whether cancelling the order now is late: less than `freeHours` before its next visit. Without a visit it is not. */
export async function cancellationNow(tx: Transaction, orderId: string, now: Date): Promise<{ rule: CancellationRule; late: boolean; freeUntil: Date | null }> {
  const rule = await cancellationRuleOf(tx);
  const next = await tx.appointment.findFirst({ where: { orderId, status: { in: COMING_VISITS } }, orderBy: { startsAt: "asc" }, select: { startsAt: true } });
  if (!next) return { rule, late: false, freeUntil: null };
  const freeUntil = new Date(next.startsAt.getTime() - rule.freeHours * HOUR_MS);
  return { rule, late: now >= freeUntil, freeUntil };
}

/**
 * Actors that cancel as the customer: the customer through the portal or a link, the visitor of the chat, and the chat
 * agent that cancels for them. A member, the system and a workflow do not; the system cancels no order for a customer.
 */
const CUSTOMER_ACTORS: readonly string[] = ["customer", "visitor", "ai"];
const byCustomer = (scope: CommandScope) => CUSTOMER_ACTORS.includes(scope.actor.type);

/** The row to `cancelled`: in time, under the rule free or fee, or entered by a member of the office. */
export const cancelsAtOnce: Guard = async ({ scope, record }) => {
  if (!byCustomer(scope)) return null;
  const { rule, late } = await cancellationNow(scope.tx, record.id, scope.now);
  return late && rule.late === "ask" ? { code: "GUARD_FAILED", reason: "decision_needed", message: "The company decides on a late cancellation." } : null;
};

/** The row that keeps the order: late, by the customer, and under the rule ask. */
export const needsDecision: Guard = async (input) =>
  (await cancelsAtOnce(input)) ? null : { code: "GUARD_FAILED", reason: "cancels_at_once", message: "This cancellation needs no decision." };

/**
 * A late cancellation with a fee gets a draft invoice of the fee for the customer: under the rule fee when the customer
 * cancels, and when a member chooses chargeFee. It runs before the visits are cancelled, which decide what is late.
 * The invoice names the order in its text and is not linked to it.
 */
export const chargeLateFee: Effect = async ({ scope, record, data }) => {
  const { rule, late } = await cancellationNow(scope.tx, record.id, scope.now);
  const charge = byCustomer(scope) ? late && rule.late === "fee" : data.values?.chargeFee === true;
  if (!charge || rule.fee <= 0) return;
  const location = await scope.tx.location.findUniqueOrThrow({ where: { id: record.location_id as string }, select: { timeZone: true } });
  // Untaxed unless the company says the fee is taxed (decided 2026-12-22).
  const taxRate = rule.taxed ? await rateOn(scope.tx, scope.tenantId, dateInZone(scope.now, location.timeZone)) : UNTAXED;
  await createInvoice(scope, { customerId: record.customer_id as string, orderId: null, kind: FEE_INVOICE_KIND }, [
    {
      orderLineId: null,
      catalogItemId: null,
      description: t("orders.cancellation.feeLine", { number: String(record.number) }),
      quantity: "1",
      unitPrice: BigInt(rule.fee),
      discount: BigInt(0),
      taxRate,
    },
  ]);
};

/**
 * The office decides on a late cancellation that the customer asked for: one task for each time of the next visit, so
 * the customer clicking again makes no second task, and a cancellation of a moved visit makes a new one.
 */
export const decisionTask: Effect = async ({ scope, record }) => {
  const { freeUntil } = await cancellationNow(scope.tx, record.id, scope.now);
  await (await tasks()).makeSystemTask(scope, {
    cause: `late_cancel:${record.id}:${freeUntil?.toISOString() ?? "none"}`,
    title: { key: "tasks.system.lateCancel", values: { number: String(record.number) } },
    subject: { type: "sales_order", id: record.id },
  });
};

/** Money taken for a cancelled order: a payment of the order, or a payment on one of its invoices, not given back. */
async function moneyTaken(tx: Transaction, orderId: string): Promise<boolean> {
  const count = await tx.payment.count({
    where: { status: { in: COUNTING_PAYMENT_STATUSES }, OR: [{ orderId }, { allocations: { some: { reversedAt: null, invoice: { orderId } } } }] },
  });
  return count > 0;
}

/** If money was taken for the cancelled order, the office gets a task to give it back. */
export const refundTask: Effect = async ({ scope, record }) => {
  if (!(await moneyTaken(scope.tx, record.id))) return;
  await (await tasks()).makeSystemTask(scope, {
    cause: `refund:${record.id}`,
    title: { key: "tasks.system.giveMoneyBack", values: { number: String(record.number) } },
    subject: { type: "sales_order", id: record.id },
  });
};
