import { z } from "zod";
import { customersInRange } from "@/modules/crm/queries";
import { defineCommand, ok, refused, type CommandResult } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { CONSENT_CHANNELS, CONSENT_PURPOSES, EMAIL, EVIDENCE_MAX, PURPOSES, SMS, UNSUBSCRIBE_EVIDENCE, type Purpose } from "./rules";

// Consent of customers (PILOT-B8). Each change is a new row that gives or takes back a consent, with its evidence; the
// newest row of a purpose and channel counts. Rows are never changed, so the history stays provable.

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound: UserError = { code: "NOT_FOUND", message: "No customer has this id.", field: ["customerId"] };

/** Whether the newest row of a purpose and channel gives the consent: true, false, or null without any row. */
export async function consentOf(tx: Transaction, customerId: string, purpose: string, channel: string): Promise<boolean | null> {
  const row = await tx.consent.findFirst({ where: { customerId, purpose, channel }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { grantedAt: true } });
  return row ? row.grantedAt !== null : null;
}

/**
 * Whether a message of a purpose may go on a channel. SMS needs a consent for its purpose (decided: for a customer
 * entered by staff or imported, SMS is off until a member sets it). Email may go unless the customer took back the
 * reminders by email; confirmations and changes always come.
 */
export async function mayReach(tx: Transaction, customerId: string, purpose: Purpose, channel: typeof EMAIL | typeof SMS): Promise<boolean> {
  const consent = await consentOf(tx, customerId, purpose, channel);
  if (channel === SMS) return consent === true;
  return purpose === PURPOSES.service || consent !== false;
}

/** Sets a consent of a customer for a purpose, on one channel or on all, with how the customer agreed or stopped. */
export const setConsent = defineCommand({
  name: "consent.set",
  permission: "customer.manage",
  input: z.object({
    customerId: z.uuid(),
    purpose: z.string(),
    channel: z.string().nullish(),
    granted: z.boolean(),
    evidence: z.string(),
  }),
  async run(scope, input): Promise<CommandResult<{ id: string }>> {
    const { tx, tenantId, now } = scope;
    const purpose = input.purpose.trim().toLowerCase();
    const channel = input.channel ? input.channel.toLowerCase() : null;
    const evidence = input.evidence.trim();
    const errors: UserError[] = [];
    if (!(CONSENT_PURPOSES as readonly string[]).includes(purpose)) errors.push(invalid(["purpose"], "This purpose does not exist."));
    if (channel && !(CONSENT_CHANNELS as readonly string[]).includes(channel)) errors.push(invalid(["channel"], "This channel does not exist."));
    // A member notes how the customer agreed (decided), so a consent without evidence is refused.
    if (!evidence) errors.push(invalid(["evidence"], "Write how the customer agreed or stopped.", "required"));
    else if (evidence.length > EVIDENCE_MAX) errors.push(invalid(["evidence"], "The text is too long.", "too_long"));
    if (errors.length > 0) return refused(...errors);
    const customer = await tx.customer.findFirst({ where: { AND: [{ id: input.customerId, mergedIntoId: null, anonymisedAt: null }, customersInRange(scopeFilter(scope, "customer.manage"))] } });
    if (!customer) return refused(notFound);
    const id = newId();
    await tx.consent.create({
      data: { id, tenantId, customerId: customer.id, purpose, channel, evidence, grantedAt: input.granted ? now : null, withdrawnAt: input.granted ? null : now, createdAt: now, updatedAt: now },
    });
    return ok({ id });
  },
});

/** The access of a customer who presses the button of an unsubscribe link: no session, only this one change. */
export const UNSUBSCRIBE_ACCESS = "public";

/**
 * Takes back the reminders by email of a customer, from the link in a reminder or the button of a mail program.
 * Confirmations and changes still come. Pressing it again adds nothing.
 */
export const unsubscribeReminders = defineCommand({
  name: "consent.unsubscribe",
  permission: UNSUBSCRIBE_ACCESS,
  input: z.object({ customerId: z.uuid() }),
  async run(scope, { customerId }): Promise<CommandResult<{ id: string | null }>> {
    const { tx, tenantId, now } = scope;
    if ((await consentOf(tx, customerId, PURPOSES.reminder, EMAIL)) === false) return ok({ id: null });
    const id = newId();
    await tx.consent.create({ data: { id, tenantId, customerId, purpose: PURPOSES.reminder, channel: EMAIL, evidence: UNSUBSCRIBE_EVIDENCE, withdrawnAt: now, createdAt: now, updatedAt: now } });
    return ok({ id });
  },
});

/** The consents of a customer in the person's range, newest first. Empty for a customer outside it. */
export async function readConsents(context: RequestContext, customerId: string) {
  return withTenant(context.tenantId, async (tx) => {
    const customer = await tx.customer.findFirst({ where: { AND: [{ id: customerId }, customersInRange(scopeFilter(context, "customer.read"))] }, select: { id: true } });
    if (!customer) return [];
    const rows = await tx.consent.findMany({ where: { customerId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return rows.map(consentNode);
  });
}

/** A consent row in the shape of the schema. */
export function consentNode(row: { id: string; customerId: string; purpose: string; channel: string | null; grantedAt: Date | null; withdrawnAt: Date | null; evidence: string; createdAt: Date; updatedAt: Date; version: number }) {
  return { ...row, __typename: "Consent", channel: row.channel ? row.channel.toUpperCase() : null };
}
