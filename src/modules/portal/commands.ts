import { z } from "zod";
import { addressSchema } from "@/modules/company/location-input";
import { CRM_NAME_MAX, CRM_TEXT_MAX, normalPhone } from "@/modules/crm/rules";
import { makeSystemTask } from "@/modules/tasks/commands";
import { defineCommand, ok, refused, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { CUSTOMER_ACCESS } from "./rules";

// The changes of PILOT-B7 part 1: a customer signs in, and a signed-in customer saves their name, phone, language and
// addresses. A customer changes only their own records: the customer is the actor of the session, never an input.

/** The access value of the sign-in, which runs before there is a session: `public` in docs/api/permissions.md. */
export const SIGN_IN_ACCESS = "public";
/** Languages a customer can choose, as the message files have them. Only English for now. */
export const PORTAL_LOCALES = ["en-US"] as const;

const id = z.uuid();
const invalid = (field: string[], message: string, reason: string): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound = (field: string[]): UserError => ({ code: "NOT_FOUND", message: "Not found.", field });

/** The signed-in customer: the actor of the session. */
function customerOf(scope: CommandScope): string {
  if (scope.actor.type !== "customer" || !scope.actor.id) throw new Error("A portal command needs a signed-in customer.");
  return scope.actor.id;
}

/**
 * Signs a confirmed address in. A known login gets the version of the terms and its time. Otherwise the login is new:
 * joined to the one customer with this email, or to a new customer with `displayName`. If several customers have the
 * email, a new one is made and the office gets a task to merge them (PILOT-B7, decided).
 * Cost: one read of the login; for a new login one count and one read of customers, and two or three inserts.
 */
export const signInCustomer = defineCommand({
  name: "customer_account.sign_in",
  permission: SIGN_IN_ACCESS,
  input: z.object({ accountId: id, email: z.string(), displayName: z.string().nullable(), termsVersion: z.string() }),
  async run(scope, { accountId, email, displayName, termsVersion }) {
    const { tx, tenantId, now } = scope;
    const account = await tx.customerAccount.findUnique({ where: { tenantId_email: { tenantId, email } } });
    if (account) {
      if (account.disabledAt) return refused(notFound(["email"]));
      await tx.customerAccount.update({
        where: { id: account.id },
        data: { termsVersion, termsAcceptedAt: now, emailVerifiedAt: account.emailVerifiedAt ?? now, updatedAt: now, version: { increment: 1 } },
      });
      return ok({ accountId: account.id });
    }
    const customers = await tx.customer.findMany({
      where: { mergedIntoId: null, anonymisedAt: null, archivedAt: null, contacts: { some: { kind: "email", valueNormalized: email } } },
      select: { id: true },
      take: 2,
    });
    let customerId = customers.length === 1 ? customers[0].id : null;
    if (!customerId) {
      if (!displayName) return refused(invalid(["displayName"], "Write your name.", "required"));
      customerId = newId();
      await tx.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName, createdAt: now, updatedAt: now } });
      await tx.customerContact.create({ data: { id: newId(), tenantId, customerId, kind: "email", value: email, valueNormalized: email, isPrimary: true, createdAt: now, updatedAt: now } });
      if (customers.length > 1) {
        await makeSystemTask(scope, { cause: `portal-sign-in-merge:${customerId}`, title: { key: "tasks.system.mergeSignedIn", values: { name: displayName } }, subject: { type: "customer", id: customerId } });
      }
    }
    await tx.customerAccount.create({
      data: { id: accountId, tenantId, customerId, email, termsVersion, termsAcceptedAt: now, emailVerifiedAt: now, createdAt: now, updatedAt: now },
    });
    return ok({ accountId });
  },
});

/**
 * Saves the name, phone and language of the signed-in customer. The phone becomes their main phone; an empty phone
 * leaves the stored phones as they are, because the office may need them. Cost: one read of the company, one update,
 * and for a phone one read and one write of a contact.
 */
export const saveProfile = defineCommand({
  name: "customer_account.profile_save",
  permission: CUSTOMER_ACCESS,
  input: z.object({ displayName: z.string(), phone: z.string().nullish(), locale: z.string().nullish() }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const customerId = customerOf(scope);
    const displayName = input.displayName.trim();
    const errors: UserError[] = [];
    if (!displayName) errors.push(invalid(["displayName"], "Write your name.", "required"));
    else if (displayName.length > CRM_NAME_MAX) errors.push(invalid(["displayName"], "The name is too long.", "too_long"));
    const { country } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { country: true } });
    const phoneText = input.phone?.trim() || null;
    const phone = phoneText ? normalPhone(phoneText, country) : null;
    if (phoneText && !phone) errors.push(invalid(["phone"], "Write a valid phone number.", "invalid"));
    if (input.locale && !(PORTAL_LOCALES as readonly string[]).includes(input.locale)) errors.push(invalid(["locale"], "Choose a language from the list.", "invalid"));
    if (errors.length > 0) return refused(...errors);
    await tx.customer.update({ where: { id: customerId }, data: { displayName, ...(input.locale ? { locale: input.locale } : {}), updatedAt: now, version: { increment: 1 } } });
    if (phone) {
      const same = await tx.customerContact.findFirst({ where: { customerId, kind: "phone", valueNormalized: phone } });
      await tx.customerContact.updateMany({ where: { customerId, kind: "phone", isPrimary: true, ...(same ? { id: { not: same.id } } : {}) }, data: { isPrimary: false, updatedAt: now } });
      if (same) await tx.customerContact.update({ where: { id: same.id }, data: { isPrimary: true, updatedAt: now } });
      else await tx.customerContact.create({ data: { id: newId(), tenantId, customerId, kind: "phone", value: phoneText!, valueNormalized: phone, isPrimary: true, createdAt: now, updatedAt: now } });
    }
    return ok({ customerId });
  },
});

/**
 * Adds or changes an address of the signed-in customer. The id of an address of someone else answers NOT_FOUND, as an
 * unknown one. Cost: one read and one write.
 */
export const saveAddress = defineCommand({
  name: "customer_account.address_save",
  permission: CUSTOMER_ACCESS,
  input: z.object({ input: z.object({ id: id.nullish(), label: z.string().nullish(), address: addressSchema, accessNotes: z.string().nullish() }) }),
  async run(scope, { input }) {
    const { tx, tenantId, now } = scope;
    const customerId = customerOf(scope);
    const label = input.label?.trim() || null;
    const accessNotes = input.accessNotes?.trim() || null;
    if (label && label.length > CRM_NAME_MAX) return refused(invalid(["input", "label"], "The label is too long.", "too_long"));
    if (accessNotes && accessNotes.length > CRM_TEXT_MAX) return refused(invalid(["input", "accessNotes"], "The notes are too long.", "too_long"));
    const fields = { label, address: input.address, accessNotes, updatedAt: now };
    if (input.id) {
      const own = await tx.customerAddress.findFirst({ where: { id: input.id, customerId, archivedAt: null }, select: { id: true } });
      if (!own) return refused(notFound(["input", "id"]));
      await tx.customerAddress.update({ where: { id: own.id }, data: { ...fields, version: { increment: 1 } } });
    } else {
      await tx.customerAddress.create({ data: { id: newId(), tenantId, customerId, ...fields, createdAt: now } });
    }
    return ok({ customerId });
  },
});
