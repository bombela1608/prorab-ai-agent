import { executeCommand, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { readNotification as readNotificationCommand, setNotificationPreference } from "./commands";
import { readNotification, readNotifications, readPreferences } from "./queries";

type Args = Record<string, unknown>;

export const notificationResolvers = {
  notifications: (_parent: unknown, args: Args, context: GraphQLContext) => readNotifications(allowed(context, "self.read"), args),

  notificationRead: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "self.manage");
    const result = (await executeCommand(readNotificationCommand, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const notification = await readNotification(session, String(args.id));
    return result.ok ? { notification, errors: [] } : { notification, errors: result.errors };
  },

  notificationPreferences: (_parent: unknown, _args: Args, context: GraphQLContext) => readPreferences(allowed(context, "self.read")),

  notificationPreferenceSet: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "self.manage");
    const result = await executeCommand(setNotificationPreference, session, args, { idempotencyKey: context.idempotencyKey });
    if (!result.ok) return { notificationPreference: null, errors: result.errors };
    const preference = (await readPreferences(session)).find((entry) => entry.topic === args.topic) ?? null;
    return { notificationPreference: preference, errors: [] };
  },
};
