import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { IN_APP, STAFF_CHANNELS } from "./notify";
import { listedTopics, ownNotification } from "./queries";
import { isTopic } from "./topics";

// Changes of notices and choices by the member themselves (PILOT-B10).

const notFound: UserError = { code: "NOT_FOUND", message: "No notification has this id.", field: ["id"] };

/** Marks a notice of the member as read. Reading it again changes nothing. */
export const readNotification = defineCommand({
  name: "notification.read",
  permission: "self.manage",
  input: z.object({ id: z.uuid(), version: z.number().int().nullish() }),
  async run(scope, { id, version }): Promise<CommandResult<{ id: string }>> {
    const notification = await ownNotification(scope.tx, scope, id);
    if (!notification) return refused(notFound);
    if (version != null && version !== notification.version) {
      return refusedWith({ id }, { code: "CONFLICT", reason: "version_old", message: "The notification was changed in the meantime." });
    }
    if (!notification.readAt) {
      await scope.tx.notification.update({ where: { id }, data: { readAt: scope.now, updatedAt: scope.now, version: { increment: 1 } } });
    }
    return ok({ id });
  },
});

/**
 * Sets the channels of one topic for the member. Only topics listed for them, and only the page and email: SMS and push
 * for staff are not offered.
 */
export const setNotificationPreference = defineCommand({
  name: "notification.preferenceSet",
  permission: "self.manage",
  input: z.object({ topic: z.string(), channels: z.array(z.string()) }),
  async run(scope, { topic, channels }): Promise<CommandResult<{ topic: string }>> {
    const membershipId = scope.access?.membershipId;
    if (!membershipId || !isTopic(topic) || !listedTopics(scope.access!).includes(topic)) {
      return refused({ code: "VALIDATION", reason: "topic_unknown", message: "There is no such topic for this member.", field: ["topic"] });
    }
    const stored = channels.map((channel) => channel.toLowerCase());
    if (stored.some((channel) => !(STAFF_CHANNELS as readonly string[]).includes(channel))) {
      return refused({ code: "VALIDATION", reason: "channel_not_offered", message: "Staff get notices on the page and by email only.", field: ["channels"] });
    }
    const unique = [...new Set(stored)].sort((a, b) => (a === IN_APP ? -1 : b === IN_APP ? 1 : a.localeCompare(b)));
    const existing = await scope.tx.notificationPreference.findFirst({ where: { membershipId, topic }, select: { id: true } });
    if (existing) {
      await scope.tx.notificationPreference.update({ where: { id: existing.id }, data: { channels: unique, updatedAt: scope.now, version: { increment: 1 } } });
    } else {
      await scope.tx.notificationPreference.create({ data: { id: newId(), tenantId: scope.tenantId, membershipId, topic, channels: unique, createdAt: scope.now, updatedAt: scope.now } });
    }
    return ok({ topic });
  },
});
