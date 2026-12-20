import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// PILOT-F3.3: the mock of the website chat settings answers as saveWidget of the server.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const CHANNELS = "{ channels { id kind publicKey allowedOrigins greeting color lastSeenAt version } }";
const SAVE = `mutation($id: ID, $input: WidgetInput!, $version: Int) { widgetSave(id: $id, input: $input, version: $version) {
  channelAccount { id allowedOrigins greeting color version } errors { code reason field }
} }`;
type Widget = { id: string; kind: string; publicKey: string; allowedOrigins: string[]; greeting: string | null; color: string | null; lastSeenAt: string | null; version: number };
type Saved = { widgetSave: { channelAccount: Widget | null; errors: { code: string; reason: string | null; field: string[] | null }[] } };

const widgetOf = async () => (await run<{ channels: Widget[] }>(CHANNELS)).channels.find((channel) => channel.kind === "WEB")!;

beforeEach(() => resetMock());

describe("the website chat of the mock", () => {
  it("has the key that the mock widget takes", async () => {
    const widget = await widgetOf();
    expect(widget.publicKey).toBe("wk_mock");
    expect(widget.lastSeenAt).not.toBeNull();
  });

  it("saves websites as origins, greeting and color, and counts the version", async () => {
    const widget = await widgetOf();
    const input = { name: "Chat", allowedOrigins: ["https://shop.example.com/", "https://shop.example.com"], greeting: " Hi! ", color: "#0a0" };
    const { widgetSave } = await run<Saved>(SAVE, { id: widget.id, input, version: widget.version });
    expect(widgetSave.errors).toEqual([]);
    expect(widgetSave.channelAccount).toMatchObject({ allowedOrigins: ["https://shop.example.com"], greeting: "Hi!", color: "#0a0", version: widget.version + 1 });
  });

  it("refuses a wrong website at its line, and an old version", async () => {
    const widget = await widgetOf();
    const wrong = await run<Saved>(SAVE, { id: widget.id, input: { name: "Chat", allowedOrigins: ["https://a.com", "a.com/page"] }, version: widget.version });
    expect(wrong.widgetSave.errors).toEqual([{ code: "VALIDATION", reason: null, field: ["input", "allowedOrigins", "1"] }]);
    const old = await run<Saved>(SAVE, { id: widget.id, input: { name: "Chat", allowedOrigins: [] }, version: widget.version - 1 });
    expect(old.widgetSave.errors[0]).toMatchObject({ code: "CONFLICT", reason: "version_old" });
  });
});
