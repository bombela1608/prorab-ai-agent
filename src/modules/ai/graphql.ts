import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { saveAiAgent } from "./commands";
import { agentById, readAgents } from "./queries";
import { readAiResults, readAiRuns } from "./results";
import { tryAgent, type TryInput } from "./run/try";

type Args = Record<string, unknown>;

/** Resolvers of the AI agent operations in docs/api/graphql/staff/02-pilot.graphql. */
export const aiResolvers = {
  aiAgents: (_parent: unknown, _args: Args, context: GraphQLContext) => readAgents(allowed(context, "ai.read")),
  aiRuns: (_parent: unknown, args: Args, context: GraphQLContext) => readAiRuns(allowed(context, "ai.read"), args),
  aiResults: (_parent: unknown, args: Args, context: GraphQLContext) => readAiResults(allowed(context, "ai.read"), args),
  async aiAgentSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const command = saveAiAgent as Command<unknown, { id: string }>;
    const result = (await executeCommand(command, allowed(context, command.permission), args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const read = (id: string) => agentById(allowed(context, "ai.read"), id);
    if (result.ok) return { aiAgent: await read(result.value.id), errors: [] };
    const id = (result.current as { id?: string } | undefined)?.id;
    return { aiAgent: id ? await read(id) : null, errors: result.errors };
  },
  /** Answers with unsaved settings; stores only the cost. A query in effect, so it needs no idempotency key. */
  aiAgentTry: (_parent: unknown, args: Args, context: GraphQLContext) => tryAgent(allowed(context, "ai.manage"), args as unknown as TryInput),
};
