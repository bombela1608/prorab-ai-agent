import { Repeater } from "graphql-yoga";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { errorFields, log } from "@/platform/log";
import { liveUpdates } from "@/platform/live";
import { readNotification } from "./queries";

// notificationReceived (PILOT-B10): each member listens on a topic of their own. A message carries only the id; the
// notice is read with the rights of the listener, as on reading the list, so one they may no longer see is not pushed.

/** The topic of the notices of one member in LiveUpdates. */
export const notificationTopic = (membershipId: string) => `notifications:${membershipId}`;

export function subscribeNotificationReceived(_parent: unknown, _args: unknown, context: GraphQLContext) {
  const session = allowed(context, "self.read");
  const membershipId = session.access?.membershipId;
  return new Repeater<NonNullable<Awaited<ReturnType<typeof readNotification>>>>(async (push, stop) => {
    if (!membershipId) {
      await stop;
      return;
    }
    const stopListening = await liveUpdates().listen(session.tenantId, notificationTopic(membershipId), (message) => {
      if (message.type !== "notification") return;
      void readNotification(session, message.id)
        .then((notice) => {
          if (notice) void push(notice);
        })
        // Logged, not swallowed, so a subscription that goes silent says why (#734). Ids only.
        .catch((error: unknown) => log.warn("A live notice could not be read", { tenantId: session.tenantId, id: message.id, ...errorFields(error) }));
    });
    await stop;
    await stopListening();
  });
}
