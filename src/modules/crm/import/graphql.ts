import { executeCommand, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { startCustomerImport } from "./commands";
import { importJobById } from "./queries";

type Args = Record<string, unknown>;

/** Resolvers of the import operations in docs/api/graphql/staff/02-pilot.graphql. */
export const importResolvers = {
  importJob: (_parent: unknown, args: Args, context: GraphQLContext) => importJobById(allowed(context, "customer.read"), String(args.id)),
  async customerImport(_parent: unknown, args: Args, context: GraphQLContext) {
    const result = (await executeCommand(startCustomerImport, allowed(context, startCustomerImport.permission), args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    if (!result.ok) return { importJob: null, errors: result.errors };
    return { importJob: await importJobById(allowed(context, "customer.manage"), result.value.id), errors: [] };
  },
};
