import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { retryKnowledge, uploadKnowledge, withdrawKnowledge } from "./commands";
import { documentById, readDocuments, readSearch, versionById } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

const run = (command: AnyCommand, args: Args, context: GraphQLContext) =>
  executeCommand(command, allowed(context, command.permission), args, { idempotencyKey: context.idempotencyKey }) as Promise<CommandResult<{ id: string }>>;

function versionMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const result = await run(command, args, context);
    const version = await versionById(allowed(context, "knowledge.read"), result.ok ? result.value.id : String(args.versionId));
    return { knowledgeVersion: version, errors: result.ok ? [] : result.errors };
  };
}

/** Resolvers of the knowledge operations in docs/api/graphql/staff/02-pilot.graphql. */
export const knowledgeResolvers = {
  knowledgeDocuments: (_parent: unknown, args: Args, context: GraphQLContext) => readDocuments(allowed(context, "knowledge.read"), args),
  knowledgeSearch: (_parent: unknown, args: Args, context: GraphQLContext) => readSearch(allowed(context, "knowledge.read"), args as { query: string; audience: string }),
  async knowledgeUpload(_parent: unknown, args: Args, context: GraphQLContext) {
    const result = await run(uploadKnowledge as AnyCommand, args, context);
    if (!result.ok) return { knowledgeDocument: null, errors: result.errors };
    return { knowledgeDocument: await documentById(allowed(context, "knowledge.read"), result.value.id), errors: [] };
  },
  knowledgeWithdraw: versionMutation(withdrawKnowledge as AnyCommand),
  knowledgeRetry: versionMutation(retryKnowledge as AnyCommand),
};
