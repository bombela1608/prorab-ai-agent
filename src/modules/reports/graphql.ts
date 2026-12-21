import { executeCommand } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { readOwnerDashboard } from "./dashboard";
import { hideGettingStarted, readGettingStarted } from "./dashboard-start";

export const reportResolvers = {
  ownerDashboard: (_parent: unknown, args: Record<string, unknown>, context: GraphQLContext) => readOwnerDashboard(allowed(context, "report.read"), args),
  gettingStarted: (_parent: unknown, _args: unknown, context: GraphQLContext) => readGettingStarted(allowed(context, "tenant.manage")),
  async gettingStartedHide(_parent: unknown, _args: unknown, context: GraphQLContext) {
    const result = await executeCommand(hideGettingStarted, allowed(context, hideGettingStarted.permission), {}, { idempotencyKey: context.idempotencyKey });
    return result.ok ? { gettingStarted: result.value, errors: [] } : { gettingStarted: null, errors: result.errors };
  },
};
