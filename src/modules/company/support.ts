import { z } from "zod";
import { audit } from "@/platform/audit";
import { defineCommand, ok, refused } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { COUNTRIES, CURRENCIES } from "./lists";
import { COMPANY_NAME_MAX } from "./workspace";

// Changes that only our support makes, on request of the company. MVP-B2 decides that a company cannot change its
// name, country or currency itself. Until the operator console of v1.0, `npm run company:change` runs these commands.

/**
 * The permission of operator actions, as in docs/api/graphql/operator.graphql. No role of a company has it, so a member
 * can never run these commands. Only the support script gives it.
 */
export const OPERATOR_PERMISSION = "operator";

const invalid = (field: string, reason: string, message: string): UserError => ({ code: "VALIDATION", reason, message, field: [field] });

const detailsInput = z.object({
  legalName: z.string().optional(),
  country: z.string().optional(),
  currency: z.string().optional(),
  /** Who asked and why, such as the number of the support request. It goes into the audit log. */
  reason: z.string().trim().min(1, "Give the reason of the change."),
});

type Details = { legalName: string; country: string; currency: string };

/**
 * Changes the name, country or currency of the company. Returns the values before and after.
 * A field that is missing or equal to the current value stays. A change of nothing writes nothing.
 * The country moves the tax rates of the company with it, because a tax rate has the country of the company as
 * jurisdiction (MVP-B6). The currency can change only while no amount exists, because amounts are never converted:
 * otherwise `GUARD_FAILED` with `currency_in_use` and the counts in `details`.
 */
export const changeCompanyDetails = defineCommand({
  name: "tenant.details.change",
  permission: OPERATOR_PERMISSION,
  input: detailsInput,
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const current: Details = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true, country: true, currency: true } });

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
      // "Standard" is the price list that new prices go to. Leads without a value carry the currency for a later value.
      await tx.priceList.updateMany({ where: { isDefault: true, currency: current.currency }, data: { currency: next.currency, updatedAt: now, version: { increment: 1 } } });
      await tx.lead.updateMany({ where: { currency: current.currency }, data: { currency: next.currency, updatedAt: now, version: { increment: 1 } } });
    }
    if (next.country !== current.country) {
      await tx.taxRate.updateMany({ where: { jurisdiction: current.country }, data: { jurisdiction: next.country, updatedAt: now, version: { increment: 1 } } });
    }

    await tx.tenant.update({ where: { id: tenantId }, data: { ...next, updatedAt: now, version: { increment: 1 } } });
    const before = Object.fromEntries(changed.map((key) => [key, current[key]]));
    const after = Object.fromEntries(changed.map((key) => [key, next[key]]));
    await audit(scope, { action: "tenant.details_changed", entityType: "tenant", entityId: tenantId, before, after: { ...after, reason: input.reason } });
    return ok({ before: current, after: next, changed });
  },
});
