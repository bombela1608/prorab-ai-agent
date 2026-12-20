import type { GraphQLResolveInfo } from "graphql";
import { asksOnlyCount } from "@/platform/graphql/resolvers";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import {
  acceptConversation,
  addInternalMessage,
  linkConversationCustomer,
  markConversationSpam,
  resolveConversation,
  returnConversationToAi,
  saveWidget,
  sendMessage,
} from "./commands";
import { channelShape, readChannels, readConversation, readConversations, readMessage, readMessages } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/** Runs a command and answers with the record as it is now, or the errors with the current record of a refusal. */
async function change<Value>(command: AnyCommand, context: GraphQLContext, args: Args, read: (id: string) => Promise<Value | null>) {
  const session = allowed(context, command.permission);
  const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
  if (result.ok) return { record: await read(result.value.id), errors: [] as unknown[] };
  const id = (result.current as { id?: string } | undefined)?.id;
  return { record: id ? await read(id).catch(() => null) : null, errors: result.errors as unknown[] };
}

function conversationMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { record, errors } = await change(command, context, args, (id) => readConversation(allowed(context, "conversation.read"), id));
    return { conversation: record, errors };
  };
}

function messageMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    // A refusal carries the conversation, not a message, so the payload then has no message.
    const { errors, record } = await change(command, context, args, (id) => readMessage(allowed(context, "conversation.read"), id));
    return { message: errors.length > 0 ? null : record, errors };
  };
}

/** Resolvers of the channel, conversation and message operations in docs/api/graphql/staff/02-pilot.graphql. */
export const conversationResolvers = {
  channels: (_parent: unknown, _args: Args, context: GraphQLContext) => readChannels(allowed(context, "channel.read")),
  conversations: (_parent: unknown, args: Args, context: GraphQLContext, info?: GraphQLResolveInfo) =>
    readConversations(allowed(context, "conversation.read"), args, { countOnly: asksOnlyCount(info) }),
  conversation: (_parent: unknown, args: Args, context: GraphQLContext) => readConversation(allowed(context, "conversation.read"), String(args.id)),
  messages: (_parent: unknown, args: Args, context: GraphQLContext) =>
    readMessages(allowed(context, "conversation.read"), args as { conversationId: string; first?: number | null; after?: string | null }),

  async widgetSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, saveWidget.permission);
    const { record, errors } = await change(saveWidget as AnyCommand, context, args, (id) =>
      withTenant(session.tenantId, async (tx) => {
        const row = await tx.channelAccount.findUnique({ where: { id } });
        return row ? channelShape(row) : null;
      }),
    );
    return { channelAccount: record, errors };
  },
  conversationAccept: conversationMutation(acceptConversation as AnyCommand),
  conversationReturnToAi: conversationMutation(returnConversationToAi as AnyCommand),
  conversationResolve: conversationMutation(resolveConversation as AnyCommand),
  conversationSpam: conversationMutation(markConversationSpam as AnyCommand),
  conversationLinkCustomer: conversationMutation(linkConversationCustomer as AnyCommand),
  messageSend: messageMutation(sendMessage as AnyCommand),
  messageAddInternal: messageMutation(addInternalMessage as AnyCommand),
};
