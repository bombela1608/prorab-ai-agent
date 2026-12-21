import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { saveBranding } from "./commands";
import { readBranding } from "./queries";

type Args = Record<string, unknown>;

/** Resolvers of `branding` and `brandingSave` in docs/api/graphql/staff/02-pilot.graphql. */
export const brandingResolvers = {
  branding: (_parent: unknown, _args: Args, context: GraphQLContext) => readBranding(allowed(context, "tenant.read")),
  async brandingSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const command = saveBranding as Command<unknown, { id: string }>;
    const result = (await executeCommand(command, allowed(context, command.permission), args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const branding = await readBranding(allowed(context, "tenant.read"));
    return { branding, errors: result.ok ? [] : result.errors };
  },
};
