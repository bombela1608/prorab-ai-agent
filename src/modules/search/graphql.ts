import { allowed } from "@/platform/graphql/session";
import type { GraphQLContext } from "@/platform/graphql/context";
import { search } from "./index";

export const searchResolvers = {
  search: (_parent: unknown, args: Record<string, unknown>, context: GraphQLContext) => search(allowed(context, "self.read"), args),
};
