import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { acceptQuote, approveQuote, decideApproval, rejectQuote, reviseQuote, saveQuote, submitQuote, withdrawQuote } from "./commands";
import { readApproval, readApprovals, readQuote, readQuotes } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/**
 * Runs a command and answers with the quote as it is now, or the errors with the current quote of a refusal. The quote
 * is read with quote.manage, so a specialist sees the quote that they just changed.
 */
function quoteMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const id = result.ok ? result.value.id : (result.current as { id?: string } | undefined)?.id;
    const quote = id ? await readQuote(session, id, command.permission) : null;
    return { quote, errors: result.ok ? [] : result.errors };
  };
}

/** Resolvers of the quote operations in docs/api/graphql/staff/02-pilot.graphql that are built. */
export const quoteResolvers = {
  quotes: (_parent: unknown, args: Args, context: GraphQLContext) => readQuotes(allowed(context, "quote.read"), args),
  quote: (_parent: unknown, args: Args, context: GraphQLContext) => readQuote(allowed(context, "quote.read"), String(args.id)),
  quoteSave: quoteMutation(saveQuote as AnyCommand),
  quoteSubmit: quoteMutation(submitQuote as AnyCommand),
  quoteRevise: quoteMutation(reviseQuote as AnyCommand),
  quoteWithdraw: quoteMutation(withdrawQuote as AnyCommand),
  quoteApprove: quoteMutation(approveQuote as AnyCommand),
  quoteAccept: quoteMutation(acceptQuote as AnyCommand),
  quoteReject: quoteMutation(rejectQuote as AnyCommand),
  approvals: (_parent: unknown, args: Args, context: GraphQLContext) => readApprovals(allowed(context, "approval.read"), args),
  approvalDecide: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, decideApproval.permission);
    const result = (await executeCommand(decideApproval as AnyCommand, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const id = result.ok ? result.value.id : (result.current as { id?: string } | undefined)?.id;
    return { approvalRequest: id ? await readApproval(session, id, decideApproval.permission) : null, errors: result.ok ? [] : result.errors };
  },
};
