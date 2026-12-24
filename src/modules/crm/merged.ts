import type { CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { scopeFilter } from "@/platform/permissions";
import { customersInRange } from "./queries";

// #557: a form opened before a merge must not put a new order, quote, invoice, payment or lead on the customer that was
// merged away, because that record would never reach the customer it was merged into (PILOT-B9).

/** A merge of a merge: the chain is followed this far to the customer that stays. Merges are rare; 5 always suffice. */
const MERGE_CHAIN_MAX = 5;

/**
 * GUARD_FAILED `customer_merged` if the customer, as the person may read it, was merged into another one; null otherwise,
 * also for a customer outside the person's range, which the caller answers as unknown. The details name the customer
 * that stays, with its name only if the person may read it. Cost: one read, and one more per merge in the chain.
 */
export async function mergedCustomerError(scope: CommandScope, customerId: string, field: string[]): Promise<UserError | null> {
  if (!scope.can("customer.read")) return null;
  const range = customersInRange(scopeFilter(scope, "customer.read"));
  const customer = await scope.tx.customer.findFirst({ where: { AND: [{ id: customerId }, range] }, select: { mergedIntoId: true } });
  if (!customer?.mergedIntoId) return null;
  let intoId = customer.mergedIntoId;
  for (let step = 1; step < MERGE_CHAIN_MAX; step += 1) {
    const next = await scope.tx.customer.findUnique({ where: { id: intoId }, select: { mergedIntoId: true } });
    if (!next?.mergedIntoId) break;
    intoId = next.mergedIntoId;
  }
  const into = await scope.tx.customer.findFirst({ where: { AND: [{ id: intoId }, range] }, select: { displayName: true } });
  return {
    code: "GUARD_FAILED",
    reason: "customer_merged",
    // The name stays out of the message, which may reach a log; the page reads it from the details.
    message: "The customer was merged into another customer. Choose that customer.",
    field,
    details: into ? { mergedIntoId: intoId, customer: into.displayName } : { mergedIntoId: intoId },
  };
}
