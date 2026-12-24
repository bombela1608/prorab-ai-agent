import type { CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
// Effects send events to other records; index.ts loads this file first, and the call happens later.
import {
  applyOrderMoney,
  billCompletedOrder,
  hasOpenDeposit,
  locationOfInvoice,
  moneyOnInvoice,
  orderSettles,
  releaseOrderOfDeposit,
  reverseAllocations,
  settleOrder,
} from "@/modules/finance/billing";
import {
  aiOn,
  assignMember,
  closeHandoff,
  createHandoff,
  handoffIfAsked,
  keepWaitingSince,
  lastWithAi,
  makeLead,
  markSpam,
  nextAiTurn,
  startAiRun,
  reopenWindowOver,
  startReopenWindow,
  unassign,
} from "@/modules/conversations/workflow";
import { purgeFromOf, rowsLeftToPurge } from "@/modules/company/purge";
import { reopenedTask } from "@/modules/crm/workflow";
import { fileStore } from "@/platform/files";
import { clearError, deleteChunks, deleteFileNow, fileStillStored, keepError, makeCurrent, newerVersionPublished, withdrawDocument } from "@/modules/knowledge/workflow";
import {
  approveRequest,
  approverCovers,
  askForApproval,
  closeForLead,
  endOpenApproval,
  followUpTask,
  freezeAndStartValidity,
  acceptedOrder,
  leadAccepted,
  leadQuoted,
  lockLeadOfQuote,
  makeNextRevision,
  noQuoteSent,
  notTheAuthor,
  recordAcceptance,
  recordDecline,
  recordViewed,
  rejectRequest,
  stillValid,
  tellAuthor,
  withdrawOpenQuotes,
  withinAuthorLimits,
} from "@/modules/quotes/workflow";
import { cancelsAtOnce, chargeLateFee, decisionTask, needsDecision, refundTask } from "@/modules/orders/cancel";
import { clearHoldReason, fulfilmentStarted, holdTask, noFulfilmentStarted } from "@/modules/orders/workflow";
import { mustTransition } from "./index";

// The workflows of the MVP, as in docs/state-machines.md#mvp-transitions. `npm run check` compares these rows with
// that table (scripts/check-transitions.ts) and fails on a difference.
// Guards and effects belong to the story that creates the table of the record; until then a row has none.

/** The record as transition sees it: its id, status and version, and the other columns of its row. */
export interface RecordRow {
  id: string;
  status: string;
  version: number;
  [column: string]: unknown;
}

export interface TransitionData {
  /** Makes a repeated event harmless: the same id again returns the earlier result. A new id is made when it is missing. */
  eventId?: string;
  /** The version the person saw. An older one answers CONFLICT with `version_old`. */
  version?: number | null;
  reason?: string | null;
  /** When it happened, if earlier than now, such as offline work. */
  occurredAt?: Date;
  /** Values for guards, effects and the event, such as the new time of a visit. */
  values?: Record<string, unknown>;
}

export interface StepInput {
  scope: CommandScope;
  record: RecordRow;
  data: TransitionData;
}

/** Returns null when the guard holds, or the refusal: GUARD_FAILED with a reason that names the text. */
export type Guard = (input: StepInput) => Promise<UserError | null>;

/** Runs in the transaction of the change. An effect on another of our records calls transition for it. */
export type Effect = (input: StepInput & { to: string }) => Promise<void>;

export interface TransitionRow {
  from: string;
  event: string;
  to: string;
  guard?: Guard;
  effects?: Effect[];
}

export interface Workflow {
  /** As in @transition(machine: ...) and in event names: the table of the status column, such as `sales_order`. */
  machine: string;
  initial: string;
  /** Rows with the same status and event are tried in this order; the first whose guard holds applies. */
  rows: TransitionRow[];
  /**
   * Locks the rows that come before this record in the fixed order of locks, such as the lead of a quote (review of
   * #541). The transition calls it before it locks the record, so two changes never wait for each other.
   */
  lockFirst?: (scope: CommandScope, id: string) => Promise<void>;
  /**
   * Columns that a CHECK allows only in one status. They are emptied in the same update that leaves it, because a
   * check runs on each statement and an effect after the update would come too late (#442).
   */
  onlyIn?: { status: string; columns: readonly string[] };
}

const row = (from: string, event: string, to: string): TransitionRow => ({ from, event, to });

/** A company with a platform hold stays held: in the MVP nothing sets it, v1.0 sends it to `suspended`. */
const noPlatformHold: Guard = async ({ record }) =>
  record.platform_hold === true ? { code: "GUARD_FAILED", reason: "platform_hold", message: "The company is held by the platform." } : null;

/** The 30 days in `closing` are over, and no legal hold stops the deletion. */
const windowOver: Guard = async ({ scope, record }) => {
  if (record.legal_hold === true) return { code: "GUARD_FAILED", reason: "legal_hold", message: "A legal hold stops the deletion." };
  const closingAt = record.closing_at instanceof Date ? record.closing_at : null;
  const purgeFrom = closingAt ? purgeFromOf(closingAt) : null;
  if (!purgeFrom || scope.now < purgeFrom) {
    return { code: "GUARD_FAILED", reason: "window_open", message: "The company can still cancel its deletion.", details: { purgeFrom: purgeFrom?.toISOString() ?? null } };
  }
  return null;
};

/**
 * Every store of the company is empty: no row is left in its tables but the history of the company itself, and no file
 * in its folder, such as one uploaded with a link made before the purge or left by a failed delete (#114). Invitation
 * links and sessions are global rows that this transaction cannot read: the purge deletes them, and a company in
 * `purging` makes no new ones, since its members have no access.
 */
const everyStoreEmpty: Guard = async ({ scope }) => {
  const left: Record<string, number | boolean> = await rowsLeftToPurge(scope.tx, scope.tenantId);
  if (!(await fileStore().folderEmpty(scope.tenantId))) left.files = true;
  return Object.keys(left).length === 0 ? null : { code: "GUARD_FAILED", reason: "purge_incomplete", message: "Rows or files of the company are left.", details: left };
};

const setClosingAt =
  (at: "now" | null): Effect =>
  async ({ scope, record }) => {
    await scope.tx.tenant.update({ where: { id: record.id }, data: { closingAt: at === "now" ? scope.now : null } });
  };

/** The row of a deleted company keeps its id, its address on the platform and its dates, without its name. */
const keepTombstone: Effect = async ({ scope, record }) => {
  await scope.tx.tenant.update({ where: { id: record.id }, data: { legalName: "" } });
};

export const TENANT: Workflow = {
  machine: "tenant",
  initial: "provisioning",
  rows: [
    row("provisioning", "provisioned", "active"),
    // MVP-I5: support deletes a company on request through these rows. V1-B6 adds the owner's own request.
    { ...row("active", "closure_requested", "closing"), effects: [setClosingAt("now")] },
    { ...row("closing", "closure_cancelled", "active"), guard: noPlatformHold, effects: [setClosingAt(null)] },
    { ...row("closing", "window_elapsed", "purging"), guard: windowOver },
    { ...row("purging", "purge_completed", "deleted"), guard: everyStoreEmpty, effects: [keepTombstone] },
  ],
};

/**
 * Counts the active owners besides one member. Every change that can take an owner out counts here, under one lock per
 * company until the end of the transaction: otherwise two owners who take each other out at the same time each still
 * see the other, and the company is left without an owner. Cost: one advisory lock and one count.
 */
export async function otherActiveOwners(scope: CommandScope, membershipId: string): Promise<number> {
  await scope.tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`owners|${scope.tenantId}`}, 0))`;
  return scope.tx.membership.count({ where: { isOwner: true, status: "active", id: { not: membershipId } } });
}

/** Refuses to take the last active owner out of the company. See MVP-B4. */
export const notLastOwner: Guard = async ({ scope, record }) => {
  if (record.is_owner !== true) return null;
  const owners = await otherActiveOwners(scope, String(record.id));
  return owners > 0 ? null : { code: "GUARD_FAILED", reason: "last_owner", message: "The last owner cannot leave the company." };
};

/** The event of the invitation timer: sent again, an invitation starts a new timer, and the old one does nothing. */
export const INVITATION_EXPIRED = "invitation_expired";

/**
 * An invitation expires only by its newest timer: one sent again starts a newer timer and ends the older ones. This
 * guard still stops an older timer that was started before they were ended (#137). The event id of a timer is the id of
 * the timer (see timers.ts), which tells which one fires.
 */
const newestInvitation: Guard = async ({ scope, record, data }) => {
  const firing = data.eventId ? await scope.tx.timer.findUnique({ where: { id: data.eventId }, select: { createdAt: true } }) : null;
  if (!firing) return null;
  const newer = await scope.tx.timer.count({ where: { entityType: "membership", entityId: record.id, event: INVITATION_EXPIRED, createdAt: { gt: firing.createdAt } } });
  return newer === 0 ? null : { code: "GUARD_FAILED", reason: "invitation_sent_again", message: "The invitation was sent again." };
};

export const MEMBERSHIP: Workflow = {
  machine: "membership",
  initial: "invited",
  rows: [
    row("invited", "owner_created", "active"),
    row("invited", "invitation_accepted", "active"),
    row("invited", "invitation_revoked", "removed"),
    { ...row("invited", INVITATION_EXPIRED, "removed"), guard: newestInvitation },
    { ...row("active", "access_suspended", "suspended"), guard: notLastOwner },
    { ...row("active", "member_removed", "removed"), guard: notLastOwner },
    row("removed", "reinvited", "invited"),
    row("suspended", "access_restored", "active"),
    row("suspended", "member_removed", "removed"),
  ],
};

/** Qualifying needs a need and a phone or email. MVP-B6. */
export const needAndContact: Guard = async ({ record }) => {
  if (typeof record.need !== "string" || !record.need.trim()) return { code: "GUARD_FAILED", reason: "need_missing", message: "The lead has no need." };
  if (!record.contact_phone && !record.contact_email) return { code: "GUARD_FAILED", reason: "contact_missing", message: "The lead has no phone and no email." };
  return null;
};

/** A lost lead has a reason. */
const reasonGiven: Guard = async ({ data }) =>
  data.reason?.trim() ? null : { code: "GUARD_FAILED", reason: "reason_missing", message: "A reason is needed." };

/** The reasons of "not a request". The command checks the other lead of a duplicate. */
export const DISQUALIFY_REASON_VALUES: readonly string[] = ["spam", "duplicate", "not_served"];
const notARequest: Guard = async ({ data }) =>
  data.reason && DISQUALIFY_REASON_VALUES.includes(data.reason) ? null : { code: "GUARD_FAILED", reason: "reason_missing", message: "Spam, duplicate or not served is needed." };

const lost = (from: string): TransitionRow => ({ ...row(from, "lead_lost", "lost"), guard: reasonGiven, effects: [withdrawOpenQuotes] });
const disqualified = (from: string): TransitionRow => ({ ...row(from, "disqualified", "disqualified"), guard: notARequest, effects: [withdrawOpenQuotes] });
const qualifiedFrom = (from: string): TransitionRow => ({ ...row(from, "qualified", "qualified"), guard: needAndContact });

/** An order wins a lead only with a customer; orderCreate links the customer of the order first. */
const customerLinked: Guard = async ({ record }) => (record.customer_id ? null : { code: "GUARD_FAILED", message: "The lead has no customer." });
const won = (from: string): TransitionRow => ({ ...row(from, "order_created", "won"), guard: customerLinked, effects: [withdrawOpenQuotes] });

// The customer of a qualified lead and its stage after a change follow in src/modules/crm, which sends every lead event.
// The rows of "quoted" are those of the pilot (PILOT-B4): the quotes of the lead send quote_sent and quote_closed.
export const LEAD: Workflow = {
  machine: "lead",
  initial: "new",
  rows: [
    row("new", "contact_made", "contacted"),
    qualifiedFrom("new"),
    won("new"),
    lost("new"),
    disqualified("new"),
    qualifiedFrom("contacted"),
    won("contacted"),
    lost("contacted"),
    disqualified("contacted"),
    row("qualified", "quote_sent", "quoted"),
    won("qualified"),
    lost("qualified"),
    disqualified("qualified"),
    row("quoted", "quote_sent", "quoted"),
    { ...row("quoted", "quote_closed", "qualified"), guard: noQuoteSent, effects: [followUpTask] },
    { ...row("quoted", "quote_accepted", "won"), effects: [withdrawOpenQuotes] },
    won("quoted"),
    lost("quoted"),
    { ...row("lost", "reopened", "contacted"), effects: [reopenedTask] },
  ],
};

/** The event of the timer of a held time. */
export const HOLD_EXPIRED = "hold_expired";

/** Held visits of an order whose time is still kept. */
async function validHolds(scope: CommandScope, orderId: string) {
  return scope.tx.appointment.findMany({ where: { orderId, status: "held", holdExpiresAt: { gt: scope.now } }, select: { id: true } });
}

/** Confirming an order needs a held visit whose time is still kept (MVP-B7). */
const visitHeld: Guard = async ({ scope, record }) =>
  (await validHolds(scope, record.id)).length > 0 ? null : { code: "GUARD_FAILED", reason: "visit_missing", message: "The order has no held visit." };

/** An open deposit invoice holds the order: it is not confirmed and does not expire until the deposit is paid or void (PILOT-B5). */
const depositSettled: Guard = async ({ scope, record }) =>
  (await hasOpenDeposit(scope.tx, record.id)) ? { code: "GUARD_FAILED", reason: "deposit_unpaid", message: "The order has an open deposit invoice." } : null;
const confirmable: Guard = async (input) => (await depositSettled(input)) ?? (await visitHeld(input));

/** Confirming an order also confirms its held visits, in the same transaction. */
const confirmHeldVisits: Effect = async ({ scope, record }) => {
  for (const visit of await validHolds(scope, record.id)) await mustTransition(scope, { workflow: APPOINTMENT, id: visit.id }, "confirmed");
};

const expiresAt = (record: RecordRow) => (record.hold_expires_at ? new Date(record.hold_expires_at as string | Date) : null);

/** A hold is confirmed only while its time is kept. */
const holdKept: Guard = async ({ scope, record }) =>
  (expiresAt(record)?.getTime() ?? 0) > scope.now.getTime() ? null : { code: "GUARD_FAILED", reason: "hold_expired", message: "The held time is no longer kept." };

/** The timer of a hold ends it only once its time is over: a renewed hold has a later end, and an older timer does nothing. */
const holdOver: Guard = async ({ scope, record }) =>
  (expiresAt(record)?.getTime() ?? 0) <= scope.now.getTime() ? null : { code: "GUARD_FAILED", reason: "hold_kept", message: "The hold was renewed." };

/** A confirmed visit keeps its time without an end of the hold. */
const holdEnds: Effect = async ({ scope, record }) => {
  await scope.tx.appointment.update({ where: { id: record.id }, data: { holdExpiresAt: null } });
};

/** A visit that is over or cancelled no longer takes the time of its employees. */
const freeTime: Effect = async ({ scope, record }) => {
  await scope.tx.appointmentAssignment.updateMany({ where: { appointmentId: record.id, isBlocking: true }, data: { isBlocking: false, updatedAt: scope.now } });
};

/** Tasks are loaded when an effect runs: their module loads the workflows, which load this file. */
const tasks = () => import("@/modules/tasks/commands");

/**
 * A visit where the customer was not there gives the office a task on its order to plan what comes next. The task has
 * no person, so everyone who may read the order sees it (PILOT-B10).
 */
const noShowTask: Effect = async ({ scope, record }) => {
  const orderId = record.order_id as string | null;
  if (!orderId) return;
  const order = await scope.tx.salesOrder.findUnique({ where: { id: orderId }, select: { number: true } });
  await (await tasks()).makeSystemTask(scope, {
    cause: `no_show:${record.id}`,
    title: { key: "tasks.system.noShow", values: { number: order?.number ?? "" } },
    subject: { type: "sales_order", id: orderId },
  });
};

/** Visits that still take the time of their employees. */
const OPEN_VISITS = ["held", "scheduled", "en_route", "arrived", "in_progress"];

/** An order cannot be cancelled while a visit of it runs: it must first end with "finish" or "return needed" (MVP-B7). */
const noVisitRunning: Guard = async ({ scope, record }) =>
  (await scope.tx.appointment.count({ where: { orderId: record.id, status: "in_progress" } })) === 0
    ? null
    : { code: "GUARD_FAILED", reason: "visit_running", message: "A visit of this order has started and is not finished." };

const cancelGuard = (also?: Guard): Guard => async (input) => (also ? await also(input) : null) ?? (await noVisitRunning(input));

/** Cancelling an order cancels its open visits, with the same reason. */
const cancelOpenVisits: Effect = async ({ scope, record, data }) => {
  const visits = await scope.tx.appointment.findMany({ where: { orderId: record.id, status: { in: OPEN_VISITS } }, select: { id: true } });
  for (const visit of visits) {
    await mustTransition(scope, { workflow: APPOINTMENT, id: visit.id }, "cancelled", { reason: data.reason ?? null });
    if (data.reason) await scope.tx.appointment.update({ where: { id: visit.id }, data: { cancelReason: data.reason } });
  }
};

/** The first started visit moves its order to `in_progress`. */
const orderWorkStarted: Effect = async ({ scope, record }) => {
  const orderId = record.order_id as string | null;
  if (!orderId) return;
  const order = await scope.tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true } });
  if (order?.status === "confirmed") await mustTransition(scope, { workflow: SALES_ORDER, id: orderId }, "work_started");
};

/**
 * When a visit is finished, no other visit of its order is open, and every visit that needed a return has a finished
 * follow-up, all open lines are fulfilled and the order is completed (MVP-B7).
 */
const orderWorkCompleted: Effect = async ({ scope, record }) => {
  const orderId = record.order_id as string | null;
  if (!orderId) return;
  const order = await scope.tx.salesOrder.findUnique({ where: { id: orderId }, select: { status: true } });
  if (order?.status !== "in_progress") return;
  const visits = await scope.tx.appointment.findMany({ where: { orderId }, select: { id: true, status: true, followUpOfId: true } });
  if (visits.some((visit) => OPEN_VISITS.includes(visit.status))) return;
  const returned = visits.filter((visit) => visit.status === "incomplete");
  if (returned.some((visit) => !visits.some((other) => other.followUpOfId === visit.id && other.status === "completed"))) return;
  await scope.tx.$executeRaw`update order_line set fulfilled_quantity = quantity, updated_at = ${scope.now}, version = version + 1 where order_id = ${orderId}::uuid and removed_at is null and fulfilment = 'appointment'`;
  await mustTransition(scope, { workflow: SALES_ORDER, id: orderId }, "work_completed");
  await scope.tx.salesOrder.update({ where: { id: orderId }, data: { completedAt: scope.now } });
};

/** A completed order gets a draft invoice of what is not billed, or is closed at once with a total of zero (MVP-B8). */
const billOrder: Effect = async ({ scope, record }) => billCompletedOrder(scope, record.id);

/** Closing needs a paid invoice, nothing to issue or to pay, and no line that is not billed (MVP-B8). */
const nothingToBill: Guard = async ({ scope, record }) =>
  (await orderSettles(scope.tx, record.id)) ? null : { code: "GUARD_FAILED", message: "Something of the order is not billed or not paid." };

export const SALES_ORDER: Workflow = {
  machine: "sales_order",
  initial: "requested",
  rows: [
    { ...row("requested", "confirmed", "confirmed"), guard: confirmable, effects: [confirmHeldVisits] },
    { ...row("requested", "declined", "cancelled"), guard: reasonGiven, effects: [cancelOpenVisits, refundTask] },
    { ...row("requested", "request_expired", "cancelled"), guard: depositSettled, effects: [cancelOpenVisits, refundTask] },
    { ...row("requested", "customer_cancelled", "cancelled"), effects: [cancelOpenVisits, refundTask] },
    // The rule for late cancelling (PILOT-B6): the fee is drafted before the visits that make it late are cancelled.
    { ...row("confirmed", "customer_cancelled", "cancelled"), guard: cancelsAtOnce, effects: [chargeLateFee, cancelOpenVisits, refundTask] },
    { ...row("confirmed", "customer_cancelled", "confirmed"), guard: needsDecision, effects: [decisionTask] },
    row("confirmed", "work_started", "in_progress"),
    { ...row("confirmed", "hold_placed", "on_hold"), effects: [cancelOpenVisits, holdTask] },
    { ...row("confirmed", "business_cancelled", "cancelled"), guard: reasonGiven, effects: [cancelOpenVisits, refundTask] },
    { ...row("in_progress", "hold_placed", "on_hold"), guard: noVisitRunning, effects: [cancelOpenVisits, holdTask] },
    { ...row("in_progress", "work_completed", "completed"), effects: [billOrder] },
    { ...row("in_progress", "business_cancelled", "cancelled"), guard: cancelGuard(reasonGiven), effects: [cancelOpenVisits, refundTask] },
    { ...row("on_hold", "hold_released", "confirmed"), guard: noFulfilmentStarted, effects: [clearHoldReason] },
    { ...row("on_hold", "hold_released", "in_progress"), guard: fulfilmentStarted, effects: [clearHoldReason] },
    { ...row("on_hold", "business_cancelled", "cancelled"), guard: reasonGiven, effects: [cancelOpenVisits, refundTask] },
    // The order needs a new visit; when it is finished, the order is completed and new lines are billed (PILOT-B6).
    { ...row("completed", "rework_opened", "in_progress"), guard: reasonGiven },
    { ...row("completed", "settled", "closed"), guard: nothingToBill },
  ],
};

export const APPOINTMENT: Workflow = {
  machine: "appointment",
  initial: "held",
  // The address of a time held in the chat, before the customer exists, leaves with the hold (PILOT-B3).
  onlyIn: { status: "held", columns: ["held_address"] },
  rows: [
    { ...row("held", "confirmed", "scheduled"), guard: holdKept, effects: [holdEnds] },
    { ...row("held", HOLD_EXPIRED, "cancelled"), guard: holdOver, effects: [freeTime] },
    { ...row("held", "cancelled", "cancelled"), effects: [freeTime] },
    row("scheduled", "rescheduled", "scheduled"),
    row("scheduled", "reassigned", "scheduled"),
    row("scheduled", "departed", "en_route"),
    { ...row("scheduled", "started", "in_progress"), effects: [orderWorkStarted] },
    { ...row("scheduled", "customer_absent", "no_show"), effects: [freeTime, noShowTask] },
    { ...row("scheduled", "cancelled", "cancelled"), effects: [freeTime] },
    row("en_route", "rescheduled", "scheduled"),
    row("en_route", "arrived", "arrived"),
    { ...row("en_route", "started", "in_progress"), effects: [orderWorkStarted] },
    { ...row("en_route", "customer_absent", "no_show"), effects: [freeTime, noShowTask] },
    { ...row("en_route", "cancelled", "cancelled"), effects: [freeTime] },
    { ...row("arrived", "started", "in_progress"), effects: [orderWorkStarted] },
    { ...row("arrived", "customer_absent", "no_show"), effects: [freeTime, noShowTask] },
    { ...row("arrived", "cancelled", "cancelled"), effects: [freeTime] },
    { ...row("in_progress", "finished", "completed"), effects: [freeTime, orderWorkCompleted] },
    { ...row("in_progress", "return_needed", "incomplete"), effects: [freeTime] },
  ],
};

const money = (value: unknown) => BigInt(value as bigint | number | string);

/**
 * Issuing needs lines with a total above zero, an order that is not cancelled (#118: its drafts can only be thrown
 * away), and an address of the location for the invoice (MVP-B8).
 */
const issuable: Guard = async ({ scope, record }) => {
  const lines = await scope.tx.invoiceLine.count({ where: { invoiceId: record.id } });
  if (lines === 0 || money(record.total) <= BigInt(0)) return { code: "GUARD_FAILED", reason: "total_not_positive", message: "The invoice has no lines or its total is zero." };
  if (record.order_id) {
    const order = await scope.tx.salesOrder.findUniqueOrThrow({ where: { id: record.order_id as string }, select: { status: true } });
    if (order.status === "cancelled") return { code: "GUARD_FAILED", reason: "order_cancelled", message: "The order is cancelled. Throw the draft away instead." };
  }
  const location = await locationOfInvoice(scope.tx, record.order_id as string | null);
  return location.address ? null : { code: "GUARD_FAILED", reason: "address_missing", message: "The location has no address, so no invoice can be issued." };
};

/** The money already taken for the order goes on the invoice. The command gave the number first; sending comes with the PDF. */
const orderMoney: Effect = async ({ scope, record }) => applyOrderMoney(scope, record.id);

/** Only an invoice without money on it can be voided, and it needs a reason. */
const voidable: Guard = async (input) => {
  const missing = await reasonGiven(input);
  if (missing) return missing;
  const paid = await input.scope.tx.paymentAllocation.count({ where: { invoiceId: input.record.id, reversedAt: null } });
  return paid === 0 ? null : { code: "GUARD_FAILED", reason: "has_payments", message: "The invoice has payments and cannot be voided." };
};

// The guards of balance_changed choose the new status from the balance that refreshBalance has just saved.
// A balance below zero, money on the invoice beyond its total, counts as paid. Payments are checked against the balance,
// so it should not happen; if it does, the payment is kept rather than rolled back for want of a row (#137).
const balanceZero: Guard = async ({ record }) => (money(record.balance) <= BigInt(0) ? null : { code: "GUARD_FAILED", message: "The invoice is not paid." });
// Paid or not is told by the money on the invoice, not by its balance, because a credit note lowers the balance
// without any payment (PILOT-B5).
const partlyPaid: Guard = async ({ scope, record }) =>
  money(record.balance) > BigInt(0) && (await moneyOnInvoice(scope.tx, record.id)) > BigInt(0) ? null : { code: "GUARD_FAILED", message: "The invoice is not partly paid." };
const nothingPaid: Guard = async ({ scope, record }) =>
  money(record.balance) > BigInt(0) && (await moneyOnInvoice(scope.tx, record.id)) === BigInt(0) ? null : { code: "GUARD_FAILED", message: "The invoice has payments." };
const balanceLeft: Guard = async ({ record }) => (money(record.balance) > BigInt(0) ? null : { code: "GUARD_FAILED", message: "The invoice is paid." });

/** A void deposit lets its order be confirmed or expire again (PILOT-B5). */
const releaseOrder: Effect = async ({ scope, record }) => releaseOrderOfDeposit(scope, record.id);

/** A paid or void invoice may let its order close. */
const settleInvoiceOrder: Effect = async ({ scope, record }) => {
  if (record.order_id) await settleOrder(scope, record.order_id as string);
};

const balanceRows = (from: string): TransitionRow[] => [
  { ...row(from, "balance_changed", "paid"), guard: balanceZero, effects: from === "paid" ? [] : [settleInvoiceOrder] },
  { ...row(from, "balance_changed", "partially_paid"), guard: partlyPaid },
  { ...row(from, "balance_changed", "open"), guard: nothingPaid },
];

export const INVOICE: Workflow = {
  machine: "invoice",
  initial: "draft",
  rows: [
    { ...row("draft", "issued", "open"), guard: issuable, effects: [orderMoney] },
    row("draft", "discarded", "void"),
    row("open", "due_date_passed", "open"),
    ...balanceRows("open"),
    { ...row("open", "voided", "void"), guard: voidable, effects: [settleInvoiceOrder, releaseOrder] },
    row("partially_paid", "due_date_passed", "partially_paid"),
    ...balanceRows("partially_paid"),
    ...balanceRows("paid"),
    // Writing off ends an invoice that will not be paid (PILOT-B5). The loss is the balance at that time, in the history.
    { ...row("open", "written_off", "uncollectible"), guard: reasonGiven, effects: [settleInvoiceOrder] },
    { ...row("partially_paid", "written_off", "uncollectible"), guard: reasonGiven, effects: [settleInvoiceOrder] },
    // A later payment or credit note is still accepted; paying the rest makes it paid.
    { ...row("uncollectible", "balance_changed", "paid"), guard: balanceZero },
    { ...row("uncollectible", "balance_changed", "uncollectible"), guard: balanceLeft },
  ],
};

/** Taking a payment back needs a reason, and takes its money off every invoice. */
const returnable: Guard = async (input) => reasonGiven(input);
const takeMoneyBack: Effect = async ({ scope, record }) => reverseAllocations(scope, record.id);

/** The settled refunds of a payment, against what was taken (PILOT-B5). */
async function refundedOf(scope: CommandScope, paymentId: string): Promise<bigint> {
  return (await scope.tx.refund.aggregate({ where: { paymentId, settledAt: { not: null } }, _sum: { amount: true } }))._sum.amount ?? BigInt(0);
}
const partlyRefunded: Guard = async ({ scope, record }) =>
  (await refundedOf(scope, record.id)) < money(record.captured_amount) ? null : { code: "GUARD_FAILED", message: "The payment is refunded in full." };
const fullyRefunded: Guard = async ({ scope, record }) =>
  (await refundedOf(scope, record.id)) >= money(record.captured_amount) ? null : { code: "GUARD_FAILED", message: "The payment is refunded in part." };
const nothingRefunded: Guard = async ({ scope, record }) => ((await refundedOf(scope, record.id)) === BigInt(0) ? null : { code: "GUARD_FAILED", message: "The payment is partly refunded." });
const somethingRefunded: Guard = async ({ scope, record }) => {
  const refunded = await refundedOf(scope, record.id);
  if (refunded === BigInt(0)) return { code: "GUARD_FAILED", message: "Nothing of the payment is refunded." };
  return refunded < money(record.captured_amount) ? null : { code: "GUARD_FAILED", message: "The payment is refunded in full." };
};
const refundRows = (from: string): TransitionRow[] => [
  { ...row(from, "refund_settled", "partially_refunded"), guard: partlyRefunded },
  { ...row(from, "refund_settled", "refunded"), guard: fullyRefunded },
];

export const PAYMENT: Workflow = {
  machine: "payment",
  initial: "pending",
  rows: [
    row("pending", "recorded_offline", "succeeded"),
    { ...row("succeeded", "payment_returned", "failed"), guard: returnable, effects: [takeMoneyBack] },
    ...refundRows("succeeded"),
    ...refundRows("partially_refunded"),
    // Rows of card payments and disputes. Only messages of the payment provider send these events, which come with the
    // adapter `stripe` in PILOT-B5 part 2, together with their effects.
    row("pending", "captured", "succeeded"),
    row("pending", "declined", "failed"),
    row("pending", "cancelled", "cancelled"),
    row("succeeded", "dispute_opened", "disputed"),
    row("partially_refunded", "dispute_opened", "disputed"),
    { ...row("disputed", "dispute_won", "succeeded"), guard: nothingRefunded },
    { ...row("disputed", "dispute_won", "partially_refunded"), guard: somethingRefunded },
    // A refund sent before the dispute may give back the whole payment while the dispute is open (#387).
    { ...row("disputed", "dispute_won", "refunded"), guard: fullyRefunded },
    // The bank took the money back: it leaves every invoice, which owe it again. A refund that settled before or during
    // the dispute already took its part off, so the invoices owe only what the bank took (review of #646).
    { ...row("disputed", "dispute_lost", "charged_back"), effects: [takeMoneyBack] },
    // A card refund that was sent before the dispute opened can still settle while it is open. The payment stays
    // disputed, and the settled refund counts when the dispute ends (`somethingRefunded`). Without this row the refund
    // worker would fail on every delivery.
    row("disputed", "refund_settled", "disputed"),
    // A refund that waited when the dispute was lost can still settle. The customer then has the money twice; the
    // worker that settles it tells a person (src/modules/finance/refunds.ts).
    row("charged_back", "refund_settled", "charged_back"),
  ],
};

/** Only the assignee sends: another member gets CONFLICT with taken_by_other (PILOT-B1). */
const byAssignee: Guard = async ({ scope, record }) =>
  scope.actor.type === "member" && record.assignee_membership_id === scope.actor.id
    ? null
    : { code: "CONFLICT", reason: "taken_by_other", message: "Another member has this conversation." };

/** A conversation row: every row keeps waiting_since right, after its own effects. */
const talk = (from: string, event: string, to: string, extra: { guard?: Guard; effects?: Effect[] } = {}): TransitionRow => ({
  ...row(from, event, to),
  ...(extra.guard ? { guard: extra.guard } : {}),
  effects: [...(extra.effects ?? []), keepWaitingSince],
});

const resolving = [startReopenWindow, makeLead];
const handingOver = [createHandoff, makeLead];

/**
 * The conversation of a customer (PILOT-B1). Its rows come from the pilot table of docs/state-machines.md. Until
 * PILOT-B3 no AI exists, so the rows to AI are refused by their guard and the rows that AI sends are not used.
 */
export const CONVERSATION: Workflow = {
  machine: "conversation",
  initial: "received",
  rows: [
    talk("received", "routed", "ai_active", { guard: aiOn, effects: [startAiRun] }),
    talk("received", "routed", "human_queued", { effects: [handoffIfAsked, makeLead] }),
    talk("received", "marked_spam", "closed", { effects: [markSpam] }),
    talk("ai_active", "ai_replied", "waiting_customer"),
    talk("ai_active", "handoff_required", "human_queued", { effects: handingOver }),
    talk("ai_active", "goal_completed", "resolved", { effects: resolving }),
    talk("ai_active", "customer_message", "ai_active", { effects: [nextAiTurn, startAiRun] }),
    talk("ai_active", "staff_accepted", "human_active", { effects: [assignMember] }),
    talk("ai_active", "marked_spam", "closed", { effects: [markSpam] }),
    talk("human_queued", "staff_accepted", "human_active", { effects: [assignMember] }),
    talk("human_queued", "customer_message", "human_queued", { effects: [nextAiTurn] }),
    talk("human_queued", "staff_resolved", "resolved", { effects: [closeHandoff, ...resolving] }),
    talk("human_queued", "marked_spam", "closed", { effects: [closeHandoff, markSpam] }),
    talk("waiting_customer", "customer_message", "ai_active", { effects: [nextAiTurn, startAiRun] }),
    talk("waiting_customer", "idle_elapsed", "resolved", { effects: resolving }),
    talk("waiting_customer", "handoff_required", "human_queued", { effects: handingOver }),
    talk("waiting_customer", "goal_completed", "resolved", { effects: resolving }),
    talk("waiting_customer", "staff_accepted", "human_active", { effects: [assignMember] }),
    talk("waiting_customer", "marked_spam", "closed", { effects: [markSpam] }),
    talk("resolved", "customer_message", "ai_active", { guard: lastWithAi, effects: [nextAiTurn, startAiRun] }),
    talk("resolved", "customer_message", "human_queued", { effects: [nextAiTurn] }),
    talk("resolved", "handoff_required", "human_queued", { effects: handingOver }),
    talk("resolved", "reopen_window_elapsed", "closed", { guard: reopenWindowOver }),
    talk("human_active", "customer_message", "human_active", { effects: [nextAiTurn] }),
    talk("human_active", "staff_replied", "human_active", { guard: byAssignee }),
    talk("human_active", "staff_accepted", "human_active", { effects: [assignMember] }),
    talk("human_active", "returned_to_ai", "waiting_customer", { guard: aiOn, effects: [unassign] }),
    talk("human_active", "staff_resolved", "resolved", { effects: resolving }),
    talk("human_active", "marked_spam", "closed", { effects: [markSpam] }),
  ],
};

/**
 * A version of a document for AI (PILOT-B2). Every version is published without review in the pilot, so the rows to
 * and from `in_review` are not used. Reading, splitting and embedding run in the worker after `scan_passed` and
 * `retried`; the previous version is archived with `replaced` in the transaction that publishes the new one.
 */
export const KNOWLEDGE_DOCUMENT_VERSION: Workflow = {
  machine: "knowledge_document_version",
  initial: "uploaded",
  rows: [
    row("uploaded", "scan_passed", "processing"),
    { ...row("uploaded", "scan_failed", "failed"), effects: [keepError, deleteFileNow] },
    { ...row("processing", "indexed", "published"), effects: [makeCurrent] },
    { ...row("processing", "indexing_failed", "failed"), effects: [keepError] },
    { ...row("failed", "retried", "processing"), guard: fileStillStored, effects: [clearError] },
    { ...row("published", "replaced", "archived"), guard: newerVersionPublished, effects: [deleteChunks] },
    { ...row("published", "withdrawn", "archived"), effects: [deleteChunks, withdrawDocument] },
  ],
};

/**
 * A quote (PILOT-B4), one row per revision. The rows are those of the pilot table of docs/state-machines.md. A quote within
 * the limits of its author and its sender is sent; otherwise the second row of `submitted` asks for an approval, which a
 * member other than the author decides. Sending, and a quote that ends, tell its lead. The customer's answers get their
 * effects in the next part of the story (#380).
 */
export const QUOTE: Workflow = {
  machine: "quote",
  initial: "draft",
  lockFirst: lockLeadOfQuote,
  rows: [
    { ...row("draft", "submitted", "sent"), guard: withinAuthorLimits, effects: [leadQuoted, freezeAndStartValidity] },
    { ...row("draft", "submitted", "pending_approval"), effects: [askForApproval] },
    { ...row("draft", "withdrawn", "withdrawn"), effects: [closeForLead] },
    { ...row("sent", "viewed", "sent"), effects: [recordViewed] },
    { ...row("sent", "accepted", "accepted"), guard: stillValid, effects: [recordAcceptance, acceptedOrder, leadAccepted, tellAuthor] },
    { ...row("sent", "declined", "declined"), effects: [recordDecline, closeForLead, tellAuthor] },
    { ...row("sent", "validity_elapsed", "expired"), effects: [closeForLead, tellAuthor] },
    { ...row("sent", "revised", "superseded"), effects: [makeNextRevision] },
    { ...row("sent", "withdrawn", "withdrawn"), effects: [closeForLead] },
    { ...row("pending_approval", "approved", "sent"), guard: approverCovers, effects: [approveRequest, leadQuoted, freezeAndStartValidity] },
    { ...row("pending_approval", "rejected", "draft"), guard: notTheAuthor, effects: [rejectRequest] },
    { ...row("pending_approval", "withdrawn", "withdrawn"), effects: [endOpenApproval, closeForLead] },
  ],
};

/**
 * The workflows that follow the pilot table of docs/state-machines.md: the table of the pilot takes the place of the MVP
 * table for each of them. A story moves a workflow here when it builds the pilot rows of it.
 */
export const PILOT_WORKFLOWS: ReadonlySet<string> = new Set([LEAD.machine, SALES_ORDER.machine, CONVERSATION.machine, KNOWLEDGE_DOCUMENT_VERSION.machine, QUOTE.machine, INVOICE.machine, PAYMENT.machine]);

/** Every workflow by machine. A story adds guards and effects to its rows, not new rows. */
export const WORKFLOWS: ReadonlyMap<string, Workflow> = new Map(
  [TENANT, MEMBERSHIP, LEAD, SALES_ORDER, APPOINTMENT, INVOICE, PAYMENT, CONVERSATION, KNOWLEDGE_DOCUMENT_VERSION, QUOTE].map((workflow) => [workflow.machine, workflow]),
);
