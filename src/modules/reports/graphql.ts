import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { readOwnerDashboard } from "./dashboard";

export const reportResolvers = {
  ownerDashboard: (_parent: unknown, args: Record<string, unknown>, context: GraphQLContext) => readOwnerDashboard(allowed(context, "report.read"), args),
};
