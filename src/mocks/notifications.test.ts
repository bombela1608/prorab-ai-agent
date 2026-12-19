import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, newMockConversation, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F9: the notifications mock answers as PILOT-B10 does, for the bell and the page of notifications.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Notice {
  id: string;
  version: number;
  title: string;
  subject: { type: string; id: string; label: string } | null;
  readAt: string | null;
}

const LIST = "query($unreadOnly: Boolean) { notifications(unreadOnly: $unreadOnly, first: 50) { nodes { id version title subject { type id label } readAt } } }";
const READ = "mutation($id: ID!, $version: Int) { notificationRead(id: $id, version: $version) { notification { id version readAt } errors { code reason } } }";
const PREFERENCES = "{ notificationPreferences { topic channels } }";
const SET = "mutation($topic: String!, $channels: [NotificationChannel!]!) { notificationPreferenceSet(topic: $topic, channels: $channels) { notificationPreference { topic channels } errors { code reason } } }";

const list = async (role: RoleName = "Owner", unreadOnly = false) => (await run<{ notifications: { nodes: Notice[] } }>(LIST, { unreadOnly }, role)).notifications.nodes;

beforeEach(() => resetMock());

describe("notifications mock", () => {
  it("tells of the waiting conversation, newest first, and of the examples", async () => {
    const notices = await list();
    expect(notices.map((entry) => entry.title)).toEqual(expect.arrayContaining(["Maria Perez waits for an answer", "New lead from the chat: J. Stone", "Rachel Cole was not reached"]));
    expect(notices[0].subject?.type).toBe("CONVERSATION");
    expect((await list("Owner", true)).every((entry) => entry.readAt === null)).toBe(true);
  });

  it("adds a notice when another conversation starts to wait", async () => {
    const before = (await list()).length;
    const id = newMockConversation("waiting");
    const notices = await list();
    expect(notices).toHaveLength(before + 1);
    expect(notices.find((entry) => entry.subject?.id === id)?.readAt).toBeNull();
  });

  it("shows a role only the topics it may be told of", async () => {
    // Finance answers no conversations and manages no leads.
    const types = (await list("Finance")).map((entry) => entry.subject?.type);
    expect(types).not.toContain("CONVERSATION");
    expect(types).not.toContain("LEAD");
  });

  it("marks a notice as read once, and refuses an old version", async () => {
    const [notice] = await list("Owner", true);
    const first = await run<{ notificationRead: { notification: { version: number; readAt: string | null }; errors: unknown[] } }>(READ, { id: notice.id, version: notice.version });
    expect(first.notificationRead.notification.readAt).not.toBeNull();
    const again = await run<{ notificationRead: { errors: { code: string; reason: string }[] } }>(READ, { id: notice.id, version: notice.version });
    expect(again.notificationRead.errors[0]).toMatchObject({ code: "CONFLICT", reason: "version_old" });
    expect((await list("Owner", true)).map((entry) => entry.id)).not.toContain(notice.id);
  });

  it("lists the topics of the role with their channels, and keeps the page and email only", async () => {
    const { notificationPreferences } = await run<{ notificationPreferences: { topic: string; channels: string[] }[] }>(PREFERENCES);
    expect(notificationPreferences.find((entry) => entry.topic === "conversation_waiting")?.channels).toEqual(["IN_APP", "EMAIL"]);
    expect(notificationPreferences.find((entry) => entry.topic === "lead_new")?.channels).toEqual(["IN_APP"]);

    const saved = await run<{ notificationPreferenceSet: { notificationPreference: { channels: string[] } } }>(SET, { topic: "lead_new", channels: ["EMAIL", "IN_APP"] });
    expect(saved.notificationPreferenceSet.notificationPreference.channels).toEqual(["IN_APP", "EMAIL"]);
    const sms = await run<{ notificationPreferenceSet: { errors: { reason: string }[] } }>(SET, { topic: "lead_new", channels: ["SMS"] });
    expect(sms.notificationPreferenceSet.errors[0].reason).toBe("channel_not_offered");
    const unknown = await run<{ notificationPreferenceSet: { errors: { reason: string }[] } }>(SET, { topic: "chat_spike", channels: [] }, "Finance");
    expect(unknown.notificationPreferenceSet.errors[0].reason).toBe("topic_unknown");
  });
});
