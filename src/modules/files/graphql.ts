import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import { addAttachment, createUpload, removeAttachment } from "./commands";
import { attachmentById, readAttachments } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;
type Ticket = { id: string; uploadUrl: string; headers: Record<string, string>; expiresAt: string | Date };

const run = (command: AnyCommand, args: Args, context: GraphQLContext) =>
  executeCommand(command, allowed(context, command.permission), args, { idempotencyKey: context.idempotencyKey }) as Promise<CommandResult<{ id: string }>>;

/** Resolvers of the file and attachment operations in docs/api/graphql/staff/01-mvp.graphql. */
export const fileResolvers = {
  attachments: (_parent: unknown, args: Args, context: GraphQLContext) => readAttachments(allowed(context, "file.read"), args as Parameters<typeof readAttachments>[1]),
  uploadCreate: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const result = await run(createUpload as AnyCommand, args, context);
    if (!result.ok) return { uploadTicket: null, errors: result.errors };
    const ticket = result.value as Ticket;
    return { uploadTicket: { fileId: ticket.id, uploadUrl: ticket.uploadUrl, headers: ticket.headers, expiresAt: new Date(ticket.expiresAt) }, errors: [] };
  },
  attachmentAdd: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const result = await run(addAttachment as AnyCommand, args, context);
    if (!result.ok) return { attachment: null, errors: result.errors };
    const session = allowed(context, "file.read");
    return { attachment: await withTenant(session.tenantId, (tx) => attachmentById(tx, session, result.value.id)), errors: [] };
  },
  attachmentRemove: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const result = await run(removeAttachment as AnyCommand, args, context);
    return result.ok ? { deletedId: result.value.id, errors: [] } : { deletedId: null, errors: result.errors };
  },
};
