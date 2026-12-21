import { executeCommand, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { readCustomer } from "../queries";
import { mergeCustomers } from "./commands";

type Args = Record<string, unknown>;

/** customerMerge and Customer.mergedInto of docs/api/graphql/staff/02-pilot.graphql (PILOT-B9). */
export const mergeResolvers = {
  async customerMerge(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, mergeCustomers.permission);
    const result = (await executeCommand(mergeCustomers, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const shown = (customerId: string | undefined) => (customerId && session.can("customer.read") ? readCustomer(session, customerId) : null);
    if (result.ok) return { customer: await shown(result.value.id), errors: [] };
    return { customer: await shown((result.current as { id?: string } | undefined)?.id), errors: result.errors };
  },
  mergedInto: (parent: { mergedIntoId?: string | null }, _args: Args, context: GraphQLContext) => (parent.mergedIntoId ? readCustomer(allowed(context, "customer.read"), parent.mergedIntoId) : null),
};
