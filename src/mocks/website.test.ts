import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F3.3: the website chat of the mock answers as saveWidget and channels of the server do.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner", slug = "alpha") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession(slug, role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Widget {
  id: string;
  kind: string;
  version: number;
  name: string;
  publicKey: string | null;
  allowedOrigins: string[] | null;
  color: string | null;
  lastSeenAt: string | null;
}

const FIELDS = "id kind version name publicKey allowedOrigins color lastSeenAt";
const CHANNELS = `{ channels { ${FIELDS} } }`;
const SAVE = `mutation($id: ID, $input: WidgetInput!, $version: Int) { widgetSave(id: $id, input: $input, version: $version) { channelAccount { ${FIELDS} } errors { code reason field } } }`;
type Saved = { widgetSave: { channelAccount: Widget | null; errors: { code: string; reason: string | null; field: string[] | null }[] } };

const widgetOf = async (slug = "alpha") => (await run<{ channels: Widget[] }>(CHANNELS, {}, "Owner", slug)).channels.find((channel) => channel.kind === "WEB") ?? null;

beforeEach(() => resetMock());

describe("the website chat of the mock", () => {
  it("lists the widget of alpha with its key and when it was seen", async () => {
    const widget = await widgetOf();
    expect(widget?.publicKey).toBe("wk_mock");
    expect(widget?.lastSeenAt).not.toBeNull();
  });

  it("saves the settings with the next version, and refuses a website that is not https or an old version", async () => {
    const widget = (await widgetOf())!;
    const input = { name: "Alpha chat", allowedOrigins: ["https://www.alpha.example/", "https://www.alpha.example"], greeting: "Hi!", color: "#0f766e" };
    const saved = await run<Saved>(SAVE, { id: widget.id, version: widget.version, input });
    expect(saved.widgetSave.errors).toEqual([]);
    expect(saved.widgetSave.channelAccount).toMatchObject({ name: "Alpha chat", allowedOrigins: ["https://www.alpha.example"], color: "#0f766e", version: widget.version + 1 });
    const wrong = await run<Saved>(SAVE, { id: widget.id, input: { ...input, allowedOrigins: ["www.alpha.example"] } });
    expect(wrong.widgetSave.errors[0]).toMatchObject({ code: "VALIDATION", field: ["input", "allowedOrigins", "0"] });
    const old = await run<Saved>(SAVE, { id: widget.id, version: widget.version, input });
    expect(old.widgetSave.errors[0]).toMatchObject({ code: "CONFLICT", reason: "version_old" });
  });

  it("makes the one widget of a company without one, with a key, and refuses a second", async () => {
    expect(await widgetOf("beta")).toBeNull();
    const input = { name: "Beta", allowedOrigins: [], greeting: null, color: null };
    const made = await run<Saved>(SAVE, { input }, "Owner", "beta");
    expect(made.widgetSave.channelAccount?.publicKey).toMatch(/^wk_/);
    expect(made.widgetSave.channelAccount?.lastSeenAt).toBeNull();
    const second = await run<Saved>(SAVE, { input }, "Owner", "beta");
    expect(second.widgetSave.errors[0]).toMatchObject({ code: "GUARD_FAILED", reason: "too_many" });
  });

  it("refuses the change to a role without channel.manage", async () => {
    const widget = (await widgetOf())!;
    await expect(run<Saved>(SAVE, { id: widget.id, input: { name: "x", allowedOrigins: [] } }, "Finance")).rejects.toThrow();
  });
});
