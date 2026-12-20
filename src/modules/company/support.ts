import { z } from "zod";
import { audit } from "@/platform/audit";
import { defineCommand, ok, refused } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { TENANT, transition } from "@/platform/transitions";
import { COUNTRIES, CURRENCIES } from "./lists";
import { CLOSING_ACTIONS } from "./purge";
import { COMPANY_NAME_MAX } from "./workspace";

/** The status of a company whose details support may change. */
const ACTIVE = "active";

// Changes that only our support makes, on request of the company. MVP-B2 decides that a company cannot change its
// name, country or currency itself, and multi-tenancy that we delete a company on request until v1.0. Until the
// operator console of v1.0, `npm run company:change`, `company:close` and `company:purge` run these commands.

/**
 * The permission of operator actions, as in docs/api/graphql/operator.graphql. No role of a company has it, so a member
 * can never run these commands. Only the support script gives it.
 */
export const OPERATOR_PERMISSION = "operator";

const invalid = (field: string, reason: string, message: string): UserError => ({ code: "VALIDATION", reason, message, field: [field] });

/** Who asked and why, such as the date and channel of the request. It goes into the audit log, so it names no person. */
const reason = z.string().trim().min(1, "Give the reason of the change.");

const detailsInput = z.object({
  legalName: z.string().optional(),
  country: z.string().optional(),
  currency: z.string().optional(),
  reason,
});

type Details = { legalName: string; country: string; currency: string };

/**
 * Changes the name, country or currency of the company. Returns the values before and after.
 * A field that is missing or equal to the current value stays. A change of nothing writes nothing.
 * The country moves the tax rates of the company with it, because a tax rate has the country of the company as
 * jurisdiction (MVP-B6), only while no invoice is issued: otherwise `GUARD_FAILED` with `country_in_use`. The currency can change only while no amount exists, because amounts are never converted:
 * otherwise `GUARD_FAILED` with `currency_in_use` and the counts in `details`.
 */
export const changeCompanyDetails = defineCommand({
  name: "tenant.details.change",
  permission: OPERATOR_PERMISSION,
  input: detailsInput,
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    // Locks the company row first: a change that saves an amount holds it for share while it reads the currency
    // (`lockCurrency`), so the count below sees every amount saved before, and no amount is saved in the old
    // currency after it (#114).
    await tx.$executeRaw`select 1 from tenant where id = ${tenantId}::uuid for update`;
    const { status, ...current }: Details & { status: string } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true, country: true, currency: true, status: true } });
    // A company that is closing, being deleted or deleted keeps its details: they would come back on its tombstone.
    if (status !== ACTIVE) return refused({ code: "GUARD_FAILED", reason: "company_closing", message: `The company is ${status}; its details do not change.` });

    const errors: UserError[] = [];
    const legalName = input.legalName?.trim();
    if (legalName !== undefined) {
      if (!legalName) errors.push(invalid("legalName", "required", "Enter the company name."));
      else if (legalName.length > COMPANY_NAME_MAX) errors.push(invalid("legalName", "too_long", "The company name is too long."));
    }
    if (input.country !== undefined && !COUNTRIES.includes(input.country)) errors.push(invalid("country", "invalid", `${input.country} is not a country code of the list.`));
    if (input.currency !== undefined && !(CURRENCIES as readonly string[]).includes(input.currency)) errors.push(invalid("currency", "invalid", `${input.currency} is not a currency of the list.`));
    if (errors.length > 0) return refused(...errors);

    const next: Details = { legalName: legalName ?? current.legalName, country: input.country ?? current.country, currency: input.currency ?? current.currency };
    const changed = (Object.keys(next) as (keyof Details)[]).filter((key) => next[key] !== current[key]);
    if (changed.length === 0) return ok({ before: current, after: current, changed });

    if (next.currency !== current.currency) {
      const amounts = {
        prices: await tx.price.count(),
        leadsWithValue: await tx.lead.count({ where: { estimatedValue: { not: null } } }),
        orders: await tx.salesOrder.count(),
        invoices: await tx.invoice.count(),
        payments: await tx.payment.count(),
      };
      if (Object.values(amounts).some((count) => count > 0)) {
        return refused({
          code: "GUARD_FAILED",
          reason: "currency_in_use",
          message: "The company already has amounts in its currency. Amounts are never converted, so the company needs a new workspace.",
          details: amounts,
        });
      }
      // Every price list moves, not only "Standard" that new prices go to: no price exists, so all are empty (#114).
      // Leads without a value carry the currency for a later value.
      await tx.priceList.updateMany({ where: { currency: current.currency }, data: { currency: next.currency, updatedAt: now, version: { increment: 1 } } });
      await tx.lead.updateMany({ where: { currency: current.currency }, data: { currency: next.currency, updatedAt: now, version: { increment: 1 } } });
    }
    if (next.country !== current.country) {
      // An issued invoice charged tax under the old country; moving its rates would file it under the new one (#134).
      const issuedInvoices = await tx.invoice.count({ where: { issuedAt: { not: null } } });
      if (issuedInvoices > 0) {
        return refused({
          code: "GUARD_FAILED",
          reason: "country_in_use",
          message: "The company has issued invoices with the tax of its country. Their tax would move to the new country, so the company needs a new workspace.",
          details: { issuedInvoices },
        });
      }
      await tx.taxRate.updateMany({ where: { jurisdiction: current.country }, data: { jurisdiction: next.country, updatedAt: now, version: { increment: 1 } } });
    }

    await tx.tenant.update({ where: { id: tenantId }, data: { ...next, updatedAt: now, version: { increment: 1 } } });
    const before = Object.fromEntries(changed.map((key) => [key, current[key]]));
    const after = Object.fromEntries(changed.map((key) => [key, next[key]]));
    await audit(scope, { action: "tenant.details_changed", entityType: "tenant", entityId: tenantId, before, after: { ...after, reason: input.reason } });
    return ok({ before: current, after: next, changed });
  },
});

/**
 * A command that sends one event of the tenant workflow to the company, with an audit entry that keeps the reason.
 * The workflow refuses an event in the wrong status with INVALID_TRANSITION, and checks its guards.
 */
function tenantEventCommand(name: string, event: string, action: string) {
  return defineCommand({
    name,
    permission: OPERATOR_PERMISSION,
    input: z.object({ reason }),
    async run(scope, input) {
      const result = await transition(scope, { workflow: TENANT, id: scope.tenantId }, event, { reason: input.reason });
      if (!result.ok) return refused(...result.errors);
      const tenant = await scope.tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { status: true, closingAt: true } });
      await audit(scope, { action, entityType: "tenant", entityId: scope.tenantId, before: { status: result.from }, after: { status: tenant.status, reason: input.reason } });
      return ok({ status: tenant.status, closingAt: tenant.closingAt });
    },
  });
}

/** Starts the deletion of an active company: `closing` for 30 days, in which `cancelCompanyClosure` undoes it. */
export const closeCompany = tenantEventCommand("tenant.close", "closure_requested", CLOSING_ACTIONS.closureRequested);

/** Undoes `closeCompany` while the company is in `closing`. */
export const cancelCompanyClosure = tenantEventCommand("tenant.closeCancel", "closure_cancelled", CLOSING_ACTIONS.closureCancelled);

/** After the 30 days: `purging`, in which the purge job may delete the rows of the company. */
export const startCompanyPurge = tenantEventCommand("tenant.purge.start", "window_elapsed", CLOSING_ACTIONS.purgeStarted);

/** After the purge job: `deleted`, only when no row of the company is left. */
export const completeCompanyPurge = tenantEventCommand("tenant.purge.complete", "purge_completed", CLOSING_ACTIONS.purgeCompleted);
